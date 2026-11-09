; Registers the .ardg media type alongside the file association electron-builder writes.
; SHCTX is the current user's hive for a per-user install, so no administrator rights are needed.

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\.ardg" "Content Type" "application/vnd.ardiground.project+zip"
  WriteRegStr SHCTX "Software\Classes\MIME\Database\Content Type\application/vnd.ardiground.project+zip" "Extension" ".ardg"
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\Classes\.ardg" "Content Type"
  DeleteRegKey SHCTX "Software\Classes\MIME\Database\Content Type\application/vnd.ardiground.project+zip"
!macroend
