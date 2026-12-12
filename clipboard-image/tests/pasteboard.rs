use super::original_png;
use objc2_app_kit::{NSPasteboard, NSPasteboardTypePNG};
use objc2_foundation::NSData;

#[test]
fn named_pasteboard_preserves_png_bytes_without_touching_the_general_clipboard() {
    let board = NSPasteboard::pasteboardWithUniqueName();
    board.clearContents();
    assert_eq!(original_png(&board).unwrap(), None);
    let bytes = b"\x89PNG\r\n\x1a\noriginal bytes";
    assert!(
        board.setData_forType(Some(&NSData::with_bytes(bytes)), unsafe { NSPasteboardTypePNG })
    );
    assert_eq!(original_png(&board).unwrap().unwrap(), bytes);
    board.clearContents();
}
