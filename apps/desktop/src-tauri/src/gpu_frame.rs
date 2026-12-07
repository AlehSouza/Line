//! Redução e conversão do quadro da tela na placa de vídeo (só Windows).
//!
//! Sem isto cada quadro saía da placa no tamanho cheio do monitor e em BGRA (4 bytes por pixel):
//! num monitor 1440p/4K a 60 fps eram de 1 a 2 GB por segundo copiados pelo processador, disputando
//! com o jogo, e o WebRTC ainda reduzia e convertia tudo de novo no processador.
//!
//! Aqui o processador de vídeo da própria placa (o mesmo que os players usam) reduz o quadro até a
//! resolução escolhida e já entrega em NV12 (1,5 byte por pixel, o formato que o codificador usa).
//! Só o resultado, bem menor, é copiado para a memória compartilhada com a página.
//! Se a placa/driver não aceitar alguma etapa, quem chama volta para o caminho antigo (BGRA).

use windows::core::Interface;
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;

pub struct GpuFrame {
    ctx: ID3D11DeviceContext,
    vctx: ID3D11VideoContext,
    vp: ID3D11VideoProcessor,
    /// Cópia do quadro capturado numa textura nossa (a do Windows nem sempre aceita virar entrada).
    copy: ID3D11Texture2D,
    input: ID3D11VideoProcessorInputView,
    out: ID3D11Texture2D,
    output: ID3D11VideoProcessorOutputView,
    staging: ID3D11Texture2D,
    pub src: (u32, u32),
    pub dst: (u32, u32),
    /// Cores no padrão BT.709 (false = o driver não deixou escolher: BT.601).
    pub bt709: bool,
}

/// Tamanho de saída: cabe em `max_w`×`max_h` mantendo a proporção (0 = sem limite), nunca aumenta e
/// é sempre par (o codificador da placa recusa tamanho ímpar).
pub fn target_size(w: u32, h: u32, max_w: u32, max_h: u32) -> (u32, u32) {
    let mut scale = 1.0f64;
    if max_w > 0 && w > max_w {
        scale = scale.min(max_w as f64 / w as f64);
    }
    if max_h > 0 && h > max_h {
        scale = scale.min(max_h as f64 / h as f64);
    }
    let (w, h) = ((w as f64 * scale).round() as u32, (h as f64 * scale).round() as u32);
    ((w & !1).max(2), (h & !1).max(2))
}

fn texture(device: &ID3D11Device, w: u32, h: u32, format: DXGI_FORMAT, usage: D3D11_USAGE, bind: D3D11_BIND_FLAG, cpu: u32) -> windows::core::Result<ID3D11Texture2D> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: w,
        Height: h,
        MipLevels: 1,
        ArraySize: 1,
        Format: format,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: usage,
        BindFlags: bind.0 as u32,
        CPUAccessFlags: cpu,
        MiscFlags: 0,
    };
    let mut tex = None;
    unsafe { device.CreateTexture2D(&desc, None, Some(&mut tex))? };
    tex.ok_or_else(|| windows::core::Error::from_hresult(windows::Win32::Foundation::E_FAIL))
}

impl GpuFrame {
    pub fn new(device: &ID3D11Device, ctx: &ID3D11DeviceContext, src: (u32, u32), format: DXGI_FORMAT, dst: (u32, u32), fps: u32) -> windows::core::Result<Self> {
        let vdev: ID3D11VideoDevice = device.cast()?;
        let vctx: ID3D11VideoContext = ctx.cast()?;
        let rate = DXGI_RATIONAL { Numerator: fps.max(1), Denominator: 1 };
        let content = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
            InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
            InputFrameRate: rate,
            InputWidth: src.0,
            InputHeight: src.1,
            OutputFrameRate: rate,
            OutputWidth: dst.0,
            OutputHeight: dst.1,
            // Qualidade: a redução é feita por hardware dedicado (custa quase nada) e com filtro melhor o texto
            // não serrilha ao reduzir de 1440p/4K.
            Usage: D3D11_VIDEO_USAGE_OPTIMAL_QUALITY,
        };
        unsafe {
            // O jogo usa a mesma placa: o trabalho da captura (cópia, redução, conversão) entra com
            // prioridade abaixo do jogo, para a transmissão não roubar quadros dele.
            if let Ok(dxgi) = device.cast::<windows::Win32::Graphics::Dxgi::IDXGIDevice>() {
                let _ = dxgi.SetGPUThreadPriority(-4);
            }
            let en = vdev.CreateVideoProcessorEnumerator(&content)?;
            let vp = vdev.CreateVideoProcessor(&en, 0)?;
            let copy = texture(device, src.0, src.1, format, D3D11_USAGE_DEFAULT, D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE, 0)?;
            let out = texture(device, dst.0, dst.1, DXGI_FORMAT_NV12, D3D11_USAGE_DEFAULT, D3D11_BIND_RENDER_TARGET, 0)?;
            let staging = texture(device, dst.0, dst.1, DXGI_FORMAT_NV12, D3D11_USAGE_STAGING, D3D11_BIND_FLAG(0), D3D11_CPU_ACCESS_READ.0 as u32)?;
            let in_desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
                FourCC: 0,
                ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
                Anonymous: D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_VPIV { MipSlice: 0, ArraySlice: 0 } },
            };
            let mut input = None;
            vdev.CreateVideoProcessorInputView(&copy, &en, &in_desc, Some(&mut input))?;
            let out_desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
                ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
                Anonymous: D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_VPOV { MipSlice: 0 } },
            };
            let mut output = None;
            vdev.CreateVideoProcessorOutputView(&out, &en, &out_desc, Some(&mut output))?;
            let fail = || windows::core::Error::from_hresult(windows::Win32::Foundation::E_FAIL);
            let (input, output) = (input.ok_or_else(fail)?, output.ok_or_else(fail)?);

            let full = RECT { left: 0, top: 0, right: src.0 as i32, bottom: src.1 as i32 };
            let target = RECT { left: 0, top: 0, right: dst.0 as i32, bottom: dst.1 as i32 };
            vctx.VideoProcessorSetStreamFrameFormat(&vp, 0, D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE);
            vctx.VideoProcessorSetStreamSourceRect(&vp, 0, true, Some(&full));
            vctx.VideoProcessorSetStreamDestRect(&vp, 0, true, Some(&target));
            vctx.VideoProcessorSetOutputTargetRect(&vp, true, Some(&target));
            // Sem filtros automáticos do driver (nitidez, redução de ruído): imagem fiel à tela.
            vctx.VideoProcessorSetStreamAutoProcessingMode(&vp, 0, false);
            // Cores: tela em RGB cheio, saída no padrão de vídeo HD (BT.709, faixa de TV), que a página
            // informa ao montar o quadro. Driver antigo sem essa escolha: fica no padrão dele (BT.601).
            let bt709 = match ctx.cast::<ID3D11VideoContext1>() {
                Ok(v1) => {
                    v1.VideoProcessorSetStreamColorSpace1(&vp, 0, DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709);
                    v1.VideoProcessorSetOutputColorSpace1(&vp, DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709);
                    true
                }
                Err(_) => false,
            };
            Ok(Self { ctx: ctx.clone(), vctx, vp, copy, input, out, output, staging, src, dst, bt709 })
        }
    }

    /// Reduz/converte `frame` e escreve o NV12 (plano Y e depois UV, sem sobra) em `dst`.
    /// Devolve quantos bytes escreveu; erro se não couber ou a placa recusar.
    pub fn process(&mut self, frame: &ID3D11Texture2D, dst: *mut u8, cap: usize) -> windows::core::Result<usize> {
        let (w, h) = (self.dst.0 as usize, self.dst.1 as usize);
        let size = w * h * 3 / 2;
        if size > cap {
            return Err(windows::core::Error::from_hresult(windows::Win32::Foundation::E_OUTOFMEMORY));
        }
        unsafe {
            self.ctx.CopyResource(&self.copy, frame);
            let stream = D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: true.into(),
                pInputSurface: core::mem::ManuallyDrop::new(Some(self.input.clone())),
                ..Default::default()
            };
            let mut streams = [stream];
            let res = self.vctx.VideoProcessorBlt(&self.vp, &self.output, 0, &streams);
            core::mem::ManuallyDrop::drop(&mut streams[0].pInputSurface);
            res?;
            self.ctx.CopyResource(&self.staging, &self.out);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.ctx.Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let pitch = mapped.RowPitch as usize;
            let src = mapped.pData as *const u8;
            // Plano Y (h linhas) e logo depois o UV (h/2 linhas), cada um com `pitch` bytes por linha.
            for y in 0..h {
                std::ptr::copy_nonoverlapping(src.add(y * pitch), dst.add(y * w), w);
            }
            let uv = src.add(pitch * h);
            let out_uv = dst.add(w * h);
            for y in 0..h / 2 {
                std::ptr::copy_nonoverlapping(uv.add(y * pitch), out_uv.add(y * w), w);
            }
            self.ctx.Unmap(&self.staging, 0);
        }
        Ok(size)
    }
}
