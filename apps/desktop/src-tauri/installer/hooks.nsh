; Ganchos do instalador NSIS do Line (Tauri).
;
; O Windows guarda os ícones dos atalhos e do app fixado na barra de tarefas
; num cache próprio. Como o caminho do Line.exe não muda entre versões, depois
; de uma atualização que troca o ícone a barra continua mostrando o antigo.
; Aqui, ao final de cada instalação ou atualização, pedimos ao Windows que
; recarregue os ícones.

!macro NSIS_HOOK_POSTINSTALL
  ; Avisa o shell que os ícones mudaram (SHCNE_ASSOCCHANGED, SHCNF_IDLIST).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x0000, p 0, p 0)'
  ; Recarrega o cache de ícones do usuário (Windows 10/11).
  IfFileExists "$SYSDIR\ie4uinit.exe" 0 +2
    nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
!macroend
