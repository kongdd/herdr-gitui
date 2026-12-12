use arboard::Clipboard;
use png::{BitDepth, ColorType, Compression, Encoder};

#[cfg(target_os = "macos")]
fn original_png(board: &objc2_app_kit::NSPasteboard) -> Result<Option<Vec<u8>>, String> {
    // TIFF-only clipboards still use the encoder below.
    let Some(data) = board.dataForType(unsafe { objc2_app_kit::NSPasteboardTypePNG }) else {
        return Ok(None);
    };
    if data.len() > super::MAX_PNG {
        return Err("clipboard image exceeds the 18 MB limit".into());
    }
    let bytes = data.to_vec();
    Ok(bytes.starts_with(b"\x89PNG\r\n\x1a\n").then_some(bytes))
}

/// 优先保留剪贴板的原始 PNG，否则将像素编码为 PNG。
pub(crate) fn clipboard_png() -> Result<Vec<u8>, String> {
    #[cfg(target_os = "macos")]
    if let Some(bytes) = original_png(&objc2_app_kit::NSPasteboard::generalPasteboard())? {
        return Ok(bytes);
    }
    let image = Clipboard::new()
        .map_err(|e| format!("clipboard unavailable: {e}"))?
        .get_image()
        .map_err(|e| format!("clipboard does not contain an image: {e}"))?;
    let width = u32::try_from(image.width).map_err(|_| "clipboard image is too wide")?;
    let height = u32::try_from(image.height).map_err(|_| "clipboard image is too tall")?;

    let mut output = Vec::with_capacity(image.bytes.len());
    let mut encoder = Encoder::new(&mut output, width, height);
    encoder.set_color(ColorType::Rgba);
    encoder.set_depth(BitDepth::Eight);
    encoder.set_compression(Compression::Fast);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(image.bytes.as_ref()))
        .map_err(|error| format!("PNG encoding failed: {error}"))?;
    Ok(output)
}

#[cfg(all(test, target_os = "macos"))]
#[path = "../tests/pasteboard.rs"]
mod pasteboard_tests;
