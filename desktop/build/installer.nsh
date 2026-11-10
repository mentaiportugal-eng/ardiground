; Registers the .ardg media type alongside the file association electron-builder writes.
; SHCTX is the current user's hive for a per-user install, so no administrator rights are needed.

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\.ardg" "Content Type" "application/vnd.ardiground.project+zip"
  WriteRegStr SHCTX "Software\Classes\MIME\Database\Content Type\application/vnd.ardiground.project+zip" "Extension" ".ardg"
  ; Tell Explorer the file types changed, so .ardg files show the new icon straight away
  ; instead of a cached one (SHCNE_ASSOCCHANGED, SHCNF_FLUSH).
  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0x1000, 0, 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\Classes\.ardg" "Content Type"
  DeleteRegKey SHCTX "Software\Classes\MIME\Database\Content Type\application/vnd.ardiground.project+zip"
!macroend
