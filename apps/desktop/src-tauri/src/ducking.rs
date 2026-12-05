//! Impede a chamada de abaixar o som dos outros apps no Windows.
//!
//! O Chromium do WebView2 abre o microfone como fluxo de comunicação (AudioCategory_Communications).
//! Com a opção padrão do Windows (Som → Comunicações → "Reduzir o volume de outros sons em 80%"),
//! isso abaixa o som de todo o resto enquanto o Line está na chamada. O Discord evita isso desligando
//! a atenuação padrão na própria sessão de áudio (IAudioSessionControl2::SetDuckingPreference).
//!
//! O áudio do WebView2 roda num processo filho (msedgewebview2.exe), então aqui ficamos de olho nas
//! sessões de áudio de todos os dispositivos e marcamos as que são de processos descendentes do Line.
//! Uma sessão nova dispara o aviso OnSessionCreated, que faz a vigia passar na hora.
//!
//! Na mesma passada a sessão ganha o nome "Line" e o ícone do Line.exe; sem isso o mixer de volume
//! do Windows mostra "Microsoft Edge WebView2" (a descrição do executável do processo filho).
//!
//! A marcação feita de fora do processo de áudio nem sempre chega antes do Windows decidir atenuar
//! (e jogos que abrem o som no meio da chamada continuavam abaixando). Por isso, enquanto o Line está
//! aberto, a opção do Windows Som → Comunicações fica em "Não fazer nada" (UserDuckingPreference = 3).
//! O valor que a pessoa tinha é guardado em HKCU\Software\Line e volta quando o Line fecha
//! ou quando a pessoa desliga "Manter o volume dos outros apps" em Configurações → Aplicativo.

use std::collections::{HashMap, HashSet};
use std::sync::mpsc;
use std::time::Duration;

use windows::core::{implement, Interface, Ref, Result, GUID, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::Media::Audio::{
    eAll, IAudioSessionControl, IAudioSessionControl2, IAudioSessionManager2, IAudioSessionNotification,
    IAudioSessionNotification_Impl, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};

/// Processos do Line: ele mesmo e todos os descendentes (WebView2, processo de áudio etc.).
fn our_tree() -> HashSet<u32> {
    let me = std::process::id();
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    unsafe {
        if let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            if Process32FirstW(snap, &mut e).is_ok() {
                loop {
                    if e.th32ProcessID != e.th32ParentProcessID {
                        children.entry(e.th32ParentProcessID).or_default().push(e.th32ProcessID);
                    }
                    if Process32NextW(snap, &mut e).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
    }
    let mut tree = HashSet::from([me]);
    let mut stack = vec![me];
    while let Some(p) = stack.pop() {
        for &c in children.get(&p).map(Vec::as_slice).unwrap_or(&[]) {
            if tree.insert(c) {
                stack.push(c);
            }
        }
    }
    tree
}

/// Nome e ícone que a sessão de áudio mostra no mixer de volume do Windows.
struct Label {
    name: HSTRING,
    icon: Option<HSTRING>,
}

impl Label {
    fn new() -> Self {
        // "caminho\\Line.exe,0": primeiro ícone embutido no executável.
        let icon = std::env::current_exe().ok().map(|p| HSTRING::from(format!("{},0", p.display())));
        Label { name: HSTRING::from("Line"), icon }
    }
}

/// Se a sessão for de um processo do Line: tira da atenuação padrão do Windows e põe nome e ícone do Line.
fn claim(session: &IAudioSessionControl, tree: &HashSet<u32>, label: &Label) {
    unsafe {
        let Ok(s2) = session.cast::<IAudioSessionControl2>() else { return };
        let Ok(pid) = s2.GetProcessId() else { return };
        if !tree.contains(&pid) {
            return;
        }
        let _ = s2.SetDuckingPreference(true);
        let ctx = GUID::zeroed();
        if differs(session.GetDisplayName(), &label.name) {
            let _ = session.SetDisplayName(PCWSTR(label.name.as_ptr()), &ctx);
        }
        if let Some(icon) = &label.icon {
            if differs(session.GetIconPath(), icon) {
                let _ = session.SetIconPath(PCWSTR(icon.as_ptr()), &ctx);
            }
        }
    }
}

/// Compara o texto atual da sessão com o desejado (e libera a memória que o Windows devolveu).
unsafe fn differs(current: Result<PWSTR>, want: &HSTRING) -> bool {
    let Ok(p) = current else { return true };
    if p.is_null() {
        return true;
    }
    let same = p.to_string().map(|s| s == want.to_string_lossy()).unwrap_or(false);
    CoTaskMemFree(Some(p.0 as _));
    !same
}

/// Aviso de sessão nova: só acorda a thread (o Windows pede para não mexer em nada dentro do aviso).
#[implement(IAudioSessionNotification)]
struct Created(mpsc::Sender<()>);

impl IAudioSessionNotification_Impl for Created_Impl {
    fn OnSessionCreated(&self, _: Ref<IAudioSessionControl>) -> Result<()> {
        let _ = self.0.send(());
        Ok(())
    }
}

const AUDIO_KEY: &str = "Software\\Microsoft\\Multimedia\\Audio";
const PREF: &str = "UserDuckingPreference";
const BACKUP_KEY: &str = "Software\\Line";
const BACKUP: &str = "UserDuckingPreferenceAntes";
/// Guardado no backup quando a pessoa nunca mexeu na opção (o valor não existia).
const ABSENT: u32 = u32::MAX;
/// "Não fazer nada" na aba Comunicações do Som do Windows.
const DO_NOTHING: u32 = 3;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn read_dword(key: &str, name: &str) -> Option<u32> {
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    let (k, n) = (wide(key), wide(name));
    let mut v = 0u32;
    let mut len = 4u32;
    let r = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            PCWSTR(k.as_ptr()),
            PCWSTR(n.as_ptr()),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut v as *mut u32 as *mut _),
            Some(&mut len),
        )
    };
    r.is_ok().then_some(v)
}

fn write_dword(key: &str, name: &str, v: u32) {
    use windows::Win32::System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_DWORD};
    let (k, n) = (wide(key), wide(name));
    unsafe {
        let _ = RegSetKeyValueW(
            HKEY_CURRENT_USER,
            PCWSTR(k.as_ptr()),
            PCWSTR(n.as_ptr()),
            REG_DWORD.0,
            Some(&v as *const u32 as *const _),
            4,
        );
    }
}

fn delete_value(key: &str, name: &str) {
    use windows::Win32::System::Registry::{RegDeleteKeyValueW, HKEY_CURRENT_USER};
    let (k, n) = (wide(key), wide(name));
    unsafe {
        let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(n.as_ptr()));
    }
}

/// Põe a opção do Windows em "Não fazer nada", guardando antes o que a pessoa tinha.
/// Se já existe backup (o Line fechou sem restaurar), mantém o backup antigo.
pub fn keep_volume_on() {
    let current = read_dword(AUDIO_KEY, PREF);
    if current == Some(DO_NOTHING) && read_dword(BACKUP_KEY, BACKUP).is_none() {
        return; // a pessoa já escolheu "Não fazer nada": nada a guardar nem a restaurar.
    }
    if read_dword(BACKUP_KEY, BACKUP).is_none() {
        write_dword(BACKUP_KEY, BACKUP, current.unwrap_or(ABSENT));
    }
    write_dword(AUDIO_KEY, PREF, DO_NOTHING);
}

/// Ao fechar o Line: devolve a opção do Windows ao que a pessoa tinha.
pub fn restore() {
    let Some(before) = read_dword(BACKUP_KEY, BACKUP) else { return };
    // Só restaura se ninguém mexeu na opção enquanto o Line estava aberto.
    if read_dword(AUDIO_KEY, PREF) == Some(DO_NOTHING) {
        if before == ABSENT {
            delete_value(AUDIO_KEY, PREF);
        } else {
            write_dword(AUDIO_KEY, PREF, before);
        }
    }
    delete_value(BACKUP_KEY, BACKUP);
}

/// Liga a vigia numa thread própria (fica viva enquanto o Line estiver aberto).
/// `keep`: escolha da pessoa em Configurações → Aplicativo (ligada por padrão).
pub fn start(keep: bool) {
    if keep {
        keep_volume_on();
    } else {
        restore();
    }
    std::thread::spawn(|| unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(devices) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) else {
            return;
        };
        let (wake, woke) = mpsc::channel();
        let notify: IAudioSessionNotification = Created(wake).into();
        // Um gerenciador por dispositivo; precisam continuar vivos para os avisos chegarem.
        let mut managers: HashMap<String, IAudioSessionManager2> = HashMap::new();
        let label = Label::new();
        loop {
            let tree = our_tree();
            if let Ok(list) = devices.EnumAudioEndpoints(eAll, DEVICE_STATE_ACTIVE) {
                let count = list.GetCount().unwrap_or(0);
                for i in 0..count {
                    let Ok(device) = list.Item(i) else { continue };
                    let Ok(id) = device.GetId() else { continue };
                    let key = id.to_string().unwrap_or_default();
                    CoTaskMemFree(Some(id.0 as _));
                    if !managers.contains_key(&key) {
                        let Ok(m) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { continue };
                        let _ = m.RegisterSessionNotification(&notify);
                        managers.insert(key.clone(), m);
                    }
                    // Passa pelas sessões que já existem (e o Windows só manda os avisos depois disso).
                    let Some(m) = managers.get(&key) else { continue };
                    let Ok(sessions) = m.GetSessionEnumerator() else { continue };
                    for j in 0..sessions.GetCount().unwrap_or(0) {
                        if let Ok(s) = sessions.GetSession(j) {
                            claim(&s, &tree, &label);
                        }
                    }
                }
            }
            // Acorda na hora quando nasce uma sessão (antes do fluxo começar), senão a cada 3 s.
            let _ = woke.recv_timeout(Duration::from_secs(3));
            while woke.try_recv().is_ok() {}
        }
    });
}
