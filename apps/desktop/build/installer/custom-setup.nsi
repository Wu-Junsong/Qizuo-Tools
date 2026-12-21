; Qizuo 工具箱 · 自研 NSIS 安装器
; ---------------------------------------------------------------
; 设计要点：
; 1) 不用 MUI，全部界面由 nsDialogs 自绘，视觉对齐品牌设计稿
; 2) 单个 Page 内切换「安装 / 进度 / 完成」三个视图，避免原生向导页跳变
; 3) 安装过程中逐文件解压并回调进度条，进度真实且可实时刷新
; 4) 卸载器同样自绘「确认 / 进度 / 完成」视图，确认后彻底清理（含 %APPDATA% 用户数据）
; 5) UI 位图由 scripts/gen-installer-assets.ps1 预渲染
; ---------------------------------------------------------------

Unicode true
; 原生控件（卸载确认页按钮、进度文案）使用简体中文
LoadLanguageFile "${NSISDIR}\Contrib\Language files\SimpChinese.nlf"
; NSIS 自带的简中语言包是台湾译者版本（通篇「解除安装」），
; 这里改成大陆习惯的「卸载」措辞。
LangString ^UninstallCaption 2052 "卸载 $(^Name)"
LangString ^UninstallBtn 2052 "卸载(&U)"
LangString ^ClickUninstall 2052 "单击 [卸载(U)] 开始卸载。"
LangString ^UninstallingSubText 2052 "卸载目录: "
LangString ^UninstallingSubCaption 2052 "正在卸载"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"

!ifndef SRC_DIR
  !define SRC_DIR "..\..\..\..\deploy\release\win-unpacked"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\..\..\..\deploy\release\Qizuo-Toolbox-Setup-0.1.0-x64.exe"
!endif
!ifndef APP_VERSION
  !define APP_VERSION "0.1.0"
!endif

!define APP_NAME "Qizuo 工具箱"
; 与 electron-builder.yml 的 executableName 保持一致（打包后的真实 exe 名）
!define APP_EXE "Qizuo-Toolbox.exe"
!define APP_ID "com.qizuo.toolbox"
!define PUBLISHER "Qizuo"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"
!define INSTALL_KEY "Software\${APP_ID}"
!define DATA_DIR "$APPDATA\Qizuo Toolbox"

; 页内「用户协议与隐私政策」正文（$\r$\n 是 NSIS 的运行时换行）
!define AGREEMENT "1. 本软件是本地桌面工具集，安装后完全在你的电脑上运行，不提供云端账号或云存储服务。$\r$\n$\r$\n2. 配置、索引与日志等数据都保存在本机的 %APPDATA%\Qizuo Toolbox 目录；卸载时会连同该目录一起删除。$\r$\n$\r$\n3. 我们不收集、不上传个人信息：没有设备指纹、没有使用统计、没有第三方统计 SDK，也不会上传你的文件、剪贴板或截图内容。$\r$\n$\r$\n4. 需要联网的功能（例如局域网传文件）只在你主动发起时工作，作用范围限于你在界面中选定或输入的内容。$\r$\n$\r$\n5. 插件由你自行安装并授权；插件声明的能力在调用前需要你确认，敏感能力（读写文件、执行命令、截屏等）每次都会提示。$\r$\n$\r$\n6. 软件包含 Electron、7-Zip 等开源组件，遵循其各自的开源许可协议。$\r$\n$\r$\n7. 软件按「现状」提供，不对使用过程中可能发生的数据丢失承担责任，重要数据请自行备份。"

; 逐文件清单（编译前由 scripts/build-installer.mjs 生成）
!include "_filelist.nsh"

!define PAGE_W 660
!define PAGE_H 400
; 向导窗口的标题栏在 PageShow 里被去掉（WS_CAPTION），非客户区归零，
; 窗口尺寸就等于页面尺寸，页面能严丝合缝铺满。
; 代价是系统不再提供拖动/关闭：顶部自绘「✥ 移动」与「✕」两个入口。
; 内容区左边界（品牌栏宽 176）
!define CX 212
!define CX_R 636

; 颜色（SetCtlColors 在本构建中按 0xRRGGBB 解析，实测验证）
!define C_TITLE 0x1A1A2E
!define C_SUB 0x6B6B80
!define C_TEXT 0x33333D
!define C_MUTED 0x9A9AAE
!define C_ACCENT 0x6C4CF1
!define C_WARN 0xC46A00
!define C_WHITE 0xFFFFFF
; 页面底色 = COLOR_BTNFACE（Win10/11 默认 0xF0F0F0）。
; 文字控件必须用这个值做背景，否则会在页面上留下白色方块；
; 也不能靠「铺一张全页白底控件」来变白——见下方 PageShow 的说明。
!define C_PAGE 0xF0F0F0

; 部分消息常量随 WinMessages.nsh 引入，必须条件定义避免重复
!ifndef WM_SETFONT
  !define WM_SETFONT 0x0030
!endif
!ifndef PBM_SETPOS
  !define PBM_SETPOS 0x0402
!endif
!ifndef PBM_SETRANGE
  !define PBM_SETRANGE 0x0401
!endif
!ifndef PBM_SETBARCOLOR
  !define PBM_SETBARCOLOR 0x0409
!endif
!ifndef PBM_SETBKCOLOR
  !define PBM_SETBKCOLOR 0x2001
!endif

Name "${APP_NAME}"
; 自绘标题栏文字（默认是「名称 + 安装」），并换成品牌图标
Caption "安装 ${APP_NAME}"
Icon "${__FILEDIR__}\..\icon.ico"
UninstallIcon "${__FILEDIR__}\..\icon.ico"
OutFile "${OUT_FILE}"
; 安装根目录刻意换到全新路径（且不带空格）：Windows 的 shell:AppsFolder 会对
; 「反复装卸过的旧精确路径」留下屏蔽记录，换根目录是唯一有效的规避手段
InstallDir "$LOCALAPPDATA\Programs\QizuoToolbox"
InstallDirRegKey HKCU "${INSTALL_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
ShowInstDetails hide
ShowUninstDetails hide
BrandingText "${APP_NAME}"
XPStyle on

; ---------------- 全局变量 ----------------
Var Dialog
Var BrandImg

; 安装视图
Var vTitle
Var vSub
Var vDirLabel
Var vDirEdit
Var vBrowse
Var vSizeHint
Var vCheckDesktop
Var vCheckRun
Var vAgree
; 协议知晓勾选框：不勾选不允许安装
Var vCheckAgree
Var vInstallBtn
Var vCancelBtn
; 无边框窗口的自绘拖动 / 关闭入口
Var vMove
Var vClose

; 协议视图
Var vAgreeTitle
Var vAgreeSub
Var vAgreeBox
Var vAgreeBack

; 进度视图
Var vProgTitle
Var vProgSub
Var vPb
Var vPercent
Var vStatus
Var vAbortBtn

; 完成视图
Var vDoneTitle
Var vDoneMark
Var vRun
Var vFinishBtn

; 卸载视图
Var View
Var ProgressCount
Var ProgressTotal
Var ProgressPct
Var WantDesktop
Var WantRun
Var WantLaunch
Var InstDirValue
; PeekMessage 用的 MSG 缓冲区（安装/卸载期间做消息检查点用）
Var MsgBuf

; 卸载视图
Var uDialog
Var uBrand
Var uMove
Var uClose
Var uTitle
Var uSub
Var uInfo
Var uPath
Var uBtnUninstall
Var uBtnCancel
Var uProgTitle
Var uProgSub
Var uPb
Var uStatus
Var uPct
Var uDoneTitle
Var uDoneInfo
Var uBtnFinish
Var uView

; ---------------- 工具宏 ----------------
!macro QZ_Font CTRL POINTS WEIGHT
  CreateFont $R9 "Microsoft YaHei" ${POINTS} ${WEIGHT}
  SendMessage ${CTRL} ${WM_SETFONT} $R9 1
!macroend

; 创建一行文字（底色与页面一致，避免白色方块）
!macro QZ_Label OUT TEXT X Y W H PT WEIGHT COLOR
  ${NSD_CreateLabel} ${X} ${Y} ${W} ${H} "${TEXT}"
  Pop ${OUT}
  SetCtlColors ${OUT} ${COLOR} ${C_PAGE}
  !insertmacro QZ_Font ${OUT} ${PT} ${WEIGHT}
!macroend

; 创建品牌栏位图
!macro QZ_Brand OUT
  ${NSD_CreateBitmap} 0 0 176 ${PAGE_H} ""
  Pop ${OUT}
  ${NSD_SetImage} ${OUT} "$PLUGINSDIR\brand.bmp" $R8
!macroend

; ---------------- 初始化 ----------------
Function .onInit
  StrCpy $LANGUAGE 2052
  InitPluginsDir
  ; 界面位图随安装器打包，运行时解到插件目录
  File /oname=$PLUGINSDIR\brand.bmp "${__FILEDIR__}\ui\brand.bmp"
  File /oname=$PLUGINSDIR\btn-install.bmp "${__FILEDIR__}\ui\btn-install.bmp"
  File /oname=$PLUGINSDIR\btn-cancel.bmp "${__FILEDIR__}\ui\btn-cancel.bmp"
  File /oname=$PLUGINSDIR\btn-abort.bmp "${__FILEDIR__}\ui\btn-abort.bmp"
  File /oname=$PLUGINSDIR\btn-finish.bmp "${__FILEDIR__}\ui\btn-finish.bmp"
  File /oname=$PLUGINSDIR\btn-browse.bmp "${__FILEDIR__}\ui\btn-browse.bmp"
  File /oname=$PLUGINSDIR\btn-back.bmp "${__FILEDIR__}\ui\btn-back.bmp"
  File /oname=$PLUGINSDIR\btn-uninstall.bmp "${__FILEDIR__}\ui\btn-uninstall.bmp"

  StrCpy $WantDesktop 1
  StrCpy $WantRun 1
  StrCpy $WantLaunch 1
  StrCpy $ProgressCount 0
  StrCpy $ProgressPct -1
  StrCpy $View "install"
  StrCpy $ProgressTotal ${ProgressTotal}

  ; 已安装过则沿用原安装目录（覆盖升级）
  ReadRegStr $0 HKCU "${INSTALL_KEY}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}

  ; 解压那个 250MB 的主 exe 时，UI 线程会连续好几秒不处理消息，系统就会把窗口标题
  ; 改成「(未响应)」并把它幽灵化（变灰、点不动），看起来像安装器崩了。关掉这个机制，
  ; 进度页在安装期间就是正常的「正在安装」外观。
  System::Call 'user32::DisableProcessWindowsGhosting()'
FunctionEnd

; 隐藏 NSIS 原生向导按钮条，让自绘按钮成为唯一交互入口
Function HideWizardChrome
  GetDlgItem $0 $HWNDPARENT 1
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
FunctionEnd

; ---------------- 页面：所有视图共用一个对话框 ----------------
Page custom PageShow PageLeave

Function PageShow
  nsDialogs::Create ${PAGE_W} ${PAGE_H}
  Pop $Dialog
  ${If} $Dialog == error
    Abort
  ${EndIf}

  ; 部分 NSIS 构建里 nsDialogs::Create 的尺寸参数不生效（对话框 rect 会是垃圾值），
  ; 必须显式 SetWindowPos 定位并缩放页面。
  System::Call 'user32::SetWindowPos(p $Dialog, p 0, i 0, i 0, i ${PAGE_W}, i ${PAGE_H}, i 0x14)'

  ; 去掉系统标题栏：向导窗口只留客户区，顶部完全自绘（品牌栏 + ✥ 移动 + ✕）。
  ; 清掉 WS_CAPTION（0x00C00000）后非客户区归零，窗口尺寸就等于页面尺寸。
  System::Call 'user32::GetWindowLong(p $HWNDPARENT, i -16) i .r1'
  IntOp $1 $1 & 0xFF3FFFFF
  System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -16, i r1)'
  ; 0x26 = SWP_NOMOVE|SWP_NOZORDER|SWP_FRAMECHANGED
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i ${PAGE_W}, i ${PAGE_H}, i 0x26)'

  ; 注意：这里绝对不能再创建「铺满整页的背景控件」（Static 或 Bitmap）。
  ; 实测：NSIS 3.0.4 页面窗口没有 WS_CLIPCHILDREN，铺满整页的 Static 会把
  ; 编辑框 / 复选框 / 位图按钮全部刷掉（只剩 SetCtlColors 过的文字可见）；
  ; 若给它加 WS_CLIPSIBLINGS，它自己又完全不绘制。两种写法都是坏的，
  ; 因此页面直接用系统底色，文字控件统一用 ${C_PAGE} 做背景色。
  !insertmacro QZ_Brand $BrandImg
  ; 品牌栏也可以直接按住拖动（窗口没有系统标题栏）
  ${NSD_OnClick} $BrandImg OnMove

  ; 无边框后系统不再提供拖动与关闭，右上角补两个自绘入口（所有视图都保留）
  nsDialogs::CreateControl "STATIC" 0x50000102 0 544 10 68 20 "✥ 移动"
  Pop $vMove
  SetCtlColors $vMove ${C_MUTED} ${C_PAGE}
  CreateFont $R9 "Microsoft YaHei" 9 400
  SendMessage $vMove ${WM_SETFONT} $R9 1
  ${NSD_OnClick} $vMove OnMove

  nsDialogs::CreateControl "STATIC" 0x50000101 0 620 8 24 24 "✕"
  Pop $vClose
  SetCtlColors $vClose ${C_MUTED} ${C_PAGE}
  CreateFont $R9 "Microsoft YaHei" 11 400
  SendMessage $vClose ${WM_SETFONT} $R9 1
  ${NSD_OnClick} $vClose OnCancel

  ; ===== 安装视图 =====
  !insertmacro QZ_Label $vTitle "安装 ${APP_NAME}" ${CX} 50 400 34 17 700 ${C_TITLE}
  !insertmacro QZ_Label $vSub "选择安装位置，开始你的高效工作之旅。" ${CX} 88 420 22 9 400 ${C_SUB}
  !insertmacro QZ_Label $vDirLabel "安装位置" ${CX} 126 200 18 8 400 ${C_TEXT}

  ${NSD_CreateText} ${CX} 148 330 26 "$INSTDIR"
  Pop $vDirEdit
  !insertmacro QZ_Font $vDirEdit 9 400

  ${NSD_CreateBitmap} 550 148 62 26 ""
  Pop $vBrowse
  ${NSD_SetImage} $vBrowse "$PLUGINSDIR\btn-browse.bmp" $R8
  ${NSD_OnClick} $vBrowse OnBrowse

  !insertmacro QZ_Label $vSizeHint "所需空间：约 380 MB" ${CX} 182 300 18 8 400 ${C_MUTED}

  ${NSD_CreateCheckbox} ${CX} 212 260 20 "创建桌面快捷方式"
  Pop $vCheckDesktop
  SetCtlColors $vCheckDesktop ${C_TEXT} ${C_PAGE}
  !insertmacro QZ_Font $vCheckDesktop 9 400
  ${NSD_Check} $vCheckDesktop

  ${NSD_CreateCheckbox} ${CX} 240 300 20 "安装完成后启动 ${APP_NAME}"
  Pop $vCheckRun
  SetCtlColors $vCheckRun ${C_TEXT} ${C_PAGE}
  !insertmacro QZ_Font $vCheckRun 9 400
  ${NSD_Check} $vCheckRun

  ; 协议行：勾选框 + 链接。放 y=310 是因为原 y=344 行只有 200px 宽（右边就是
  ; 安装按钮），塞不下「勾选框 + 链接」两个控件；上方整行空间充裕。
  ${NSD_CreateCheckbox} ${CX} 310 145 18 "我已知晓并同意"
  Pop $vCheckAgree
  SetCtlColors $vCheckAgree ${C_TEXT} ${C_PAGE}
  !insertmacro QZ_Font $vCheckAgree 9 400

  ; 协议链接：SysLink 的点击走 WM_NOTIFY，nsDialogs 挂不上回调（点了没反应），
  ; 这里换成带 SS_NOTIFY 的 Static —— 点击发 STN_CLICKED，${NSD_OnClick} 能接住。
  nsDialogs::CreateControl "STATIC" 0x50000100 0 364 310 180 20 "用户协议与隐私政策"
  Pop $vAgree
  SetCtlColors $vAgree ${C_ACCENT} ${C_PAGE}
  CreateFont $R9 "Microsoft YaHei" 9 400 /UNDERLINE
  SendMessage $vAgree ${WM_SETFONT} $R9 1
  ${NSD_OnClick} $vAgree OnAgree

  ${NSD_CreateBitmap} 416 338 126 38 ""
  Pop $vInstallBtn
  ${NSD_SetImage} $vInstallBtn "$PLUGINSDIR\btn-install.bmp" $R8
  ${NSD_OnClick} $vInstallBtn OnInstall

  ${NSD_CreateBitmap} 552 338 84 38 ""
  Pop $vCancelBtn
  ${NSD_SetImage} $vCancelBtn "$PLUGINSDIR\btn-cancel.bmp" $R8
  ${NSD_OnClick} $vCancelBtn OnCancel

  ; ===== 进度视图 =====
  !insertmacro QZ_Label $vProgTitle "正在安装 ${APP_NAME}" ${CX} 50 400 34 17 700 ${C_TITLE}
  !insertmacro QZ_Label $vProgSub "正在安装，请稍候…" ${CX} 88 420 22 9 400 ${C_SUB}

  ; 进度条：关掉主题才能用 PBM_SETBARCOLOR 上品牌色。
  ; 注意 PBM_* 的颜色是 COLORREF（0xBBGGRR），与 SetCtlColors 的 0xRRGGBB 相反，
  ; 写反了就会出现粉色进度条。品牌紫 0x6C4CF1 -> COLORREF 0xF14C6C。
  nsDialogs::CreateControl "msctls_progress32" 0x50000001 0 ${CX} 150 424 12 ""
  Pop $vPb
  System::Call 'uxtheme::SetWindowTheme(p $vPb, w "", w "")'
  SendMessage $vPb ${PBM_SETRANGE} 0 "0x00640000"
  SendMessage $vPb ${PBM_SETBARCOLOR} 0 0xF14C6C
  SendMessage $vPb ${PBM_SETBKCOLOR} 0 0xEAE0E0

  !insertmacro QZ_Label $vStatus "正在准备安装…" ${CX} 172 320 20 9 400 ${C_TEXT}
  !insertmacro QZ_Label $vPercent "0%" 566 172 70 20 9 400 ${C_ACCENT}

  ${NSD_CreateBitmap} 536 338 100 38 ""
  Pop $vAbortBtn
  ${NSD_SetImage} $vAbortBtn "$PLUGINSDIR\btn-abort.bmp" $R8
  ${NSD_OnClick} $vAbortBtn OnAbort

  ; ===== 完成视图 =====
  !insertmacro QZ_Label $vDoneTitle "安装完成" ${CX} 50 400 34 17 700 ${C_TITLE}
  !insertmacro QZ_Label $vDoneMark "✓  ${APP_NAME} 已成功安装到你的电脑。" ${CX} 108 400 24 10 400 ${C_TEXT}

  ${NSD_CreateCheckbox} ${CX} 168 300 20 "立即启动 ${APP_NAME}"
  Pop $vRun
  SetCtlColors $vRun ${C_TEXT} ${C_PAGE}
  !insertmacro QZ_Font $vRun 9 400
  ${NSD_Check} $vRun

  ${NSD_CreateBitmap} 510 338 126 38 ""
  Pop $vFinishBtn
  ${NSD_SetImage} $vFinishBtn "$PLUGINSDIR\btn-finish.bmp" $R8
  ${NSD_OnClick} $vFinishBtn OnFinish

  ; ===== 协议视图 =====
  !insertmacro QZ_Label $vAgreeTitle "用户协议与隐私政策" ${CX} 50 400 34 17 700 ${C_TITLE}
  !insertmacro QZ_Label $vAgreeSub "本工具完全在本机运行，不收集、不上传你的任何数据。" ${CX} 88 420 22 9 400 ${C_SUB}

  ; 只读多行编辑框：自带滚动条，协议再长也不用自己排版。
  ; style = WS_CHILD|WS_VISIBLE|WS_VSCROLL|ES_MULTILINE|ES_AUTOVSCROLL|ES_READONLY
  ; exstyle = WS_EX_CLIENTEDGE（一条系统边框）
  nsDialogs::CreateControl "EDIT" 0x50200844 0x00000200 ${CX} 118 424 200 ""
  Pop $vAgreeBox
  ${NSD_SetText} $vAgreeBox "${AGREEMENT}"
  !insertmacro QZ_Font $vAgreeBox 9 400

  ${NSD_CreateBitmap} 552 338 84 38 ""
  Pop $vAgreeBack
  ${NSD_SetImage} $vAgreeBack "$PLUGINSDIR\btn-back.bmp" $R8
  ${NSD_OnClick} $vAgreeBack OnAgreeBack

  ; 初始只显示安装视图
  Call ShowInstallView
  Call HideWizardChrome

  ; 安装期间的消息检查点缓冲区（见 TickProgress）
  System::Alloc 32
  Pop $MsgBuf

  ; 强制整窗重绘，避免缩放后子控件停留在未绘制状态
  System::Call 'user32::RedrawWindow(p $HWNDPARENT, p 0, p 0, i 0x185)'
  nsDialogs::Show
FunctionEnd

; 逐个隐藏控件，避免用循环句柄数组（NSIS 数组开销大且易错）
Function HideAllViews
  ShowWindow $vTitle ${SW_HIDE}
  ShowWindow $vSub ${SW_HIDE}
  ShowWindow $vDirLabel ${SW_HIDE}
  ShowWindow $vDirEdit ${SW_HIDE}
  ShowWindow $vBrowse ${SW_HIDE}
  ShowWindow $vSizeHint ${SW_HIDE}
  ShowWindow $vCheckDesktop ${SW_HIDE}
  ShowWindow $vCheckRun ${SW_HIDE}
  ShowWindow $vCheckAgree ${SW_HIDE}
  ShowWindow $vAgree ${SW_HIDE}
  ShowWindow $vInstallBtn ${SW_HIDE}
  ShowWindow $vCancelBtn ${SW_HIDE}
  ShowWindow $vProgTitle ${SW_HIDE}
  ShowWindow $vProgSub ${SW_HIDE}
  ShowWindow $vPb ${SW_HIDE}
  ShowWindow $vStatus ${SW_HIDE}
  ShowWindow $vPercent ${SW_HIDE}
  ShowWindow $vAbortBtn ${SW_HIDE}
  ShowWindow $vDoneTitle ${SW_HIDE}
  ShowWindow $vDoneMark ${SW_HIDE}
  ShowWindow $vRun ${SW_HIDE}
  ShowWindow $vFinishBtn ${SW_HIDE}
  ShowWindow $vAgreeTitle ${SW_HIDE}
  ShowWindow $vAgreeSub ${SW_HIDE}
  ShowWindow $vAgreeBox ${SW_HIDE}
  ShowWindow $vAgreeBack ${SW_HIDE}
FunctionEnd

Function ShowInstallView
  Call HideAllViews
  ShowWindow $vTitle ${SW_SHOW}
  ShowWindow $vSub ${SW_SHOW}
  ShowWindow $vDirLabel ${SW_SHOW}
  ShowWindow $vDirEdit ${SW_SHOW}
  ShowWindow $vBrowse ${SW_SHOW}
  ShowWindow $vSizeHint ${SW_SHOW}
  ShowWindow $vCheckDesktop ${SW_SHOW}
  ShowWindow $vCheckRun ${SW_SHOW}
  ShowWindow $vCheckAgree ${SW_SHOW}
  ShowWindow $vAgree ${SW_SHOW}
  ShowWindow $vInstallBtn ${SW_SHOW}
  ShowWindow $vCancelBtn ${SW_SHOW}
  ; 从协议视图返回时这些 Static 也需要重设文本才会重绘
  ${NSD_SetText} $vTitle "安装 ${APP_NAME}"
  ${NSD_SetText} $vSub "选择安装位置，开始你的高效工作之旅。"
  ${NSD_SetText} $vDirLabel "安装位置"
  ${NSD_SetText} $vSizeHint "所需空间：约 380 MB"
  ${NSD_SetText} $vAgree "用户协议与隐私政策"
  StrCpy $View "install"
FunctionEnd

Function ShowAgreementView
  Call HideAllViews
  ShowWindow $vAgreeTitle ${SW_SHOW}
  ShowWindow $vAgreeSub ${SW_SHOW}
  ShowWindow $vAgreeBox ${SW_SHOW}
  ShowWindow $vAgreeBack ${SW_SHOW}
  ${NSD_SetText} $vAgreeTitle "用户协议与隐私政策"
  ${NSD_SetText} $vAgreeSub "本工具完全在本机运行，不收集、不上传你的任何数据。"
  StrCpy $View "agreement"
FunctionEnd

Function ShowProgressView
  Call HideAllViews
  ShowWindow $vProgTitle ${SW_SHOW}
  ShowWindow $vProgSub ${SW_SHOW}
  ShowWindow $vPb ${SW_SHOW}
  ShowWindow $vStatus ${SW_SHOW}
  ShowWindow $vPercent ${SW_SHOW}
  ShowWindow $vAbortBtn ${SW_SHOW}
  ; 关键：只 ShowWindow 的话这两个 Static 不会重绘（停留在隐藏前的空白），
  ; 必须重设一次文本触发 WM_PAINT，否则进度页看不到标题。
  ${NSD_SetText} $vProgTitle "正在安装 ${APP_NAME}"
  ${NSD_SetText} $vProgSub "正在安装，请稍候…"
  ${NSD_SetText} $vStatus "正在准备安装…"
  ${NSD_SetText} $vPercent "0%"
  StrCpy $View "progress"
FunctionEnd

Function ShowDoneView
  Call HideAllViews
  ShowWindow $vDoneTitle ${SW_SHOW}
  ShowWindow $vDoneMark ${SW_SHOW}
  ShowWindow $vRun ${SW_SHOW}
  ShowWindow $vFinishBtn ${SW_SHOW}
  ${NSD_SetText} $vDoneTitle "安装完成"
  ${NSD_SetText} $vDoneMark "✓  ${APP_NAME} 已成功安装到你的电脑。"
  StrCpy $View "done"
FunctionEnd

; ---------------- 交互 ----------------
Function OnBrowse
  System::Call '*(p $HWNDPARENT, p 0, p 0, t "选择安装位置", i 0x0001, p 0, p 0, i 0) p .r0'
  System::Call 'shell32::SHBrowseForFolder(p r0) p .r1'
  StrCmp $r1 0 done
  System::Alloc 1024
  Pop $r2
  System::Call 'shell32::SHGetPathFromIDList(p r1, p r2) i .r3'
  StrCmp $r3 0 done
  ${NSD_SetText} $vDirEdit "$r2"
done:
  System::Free $r2
  System::Free $r1
  System::Free $r0
FunctionEnd

; 无边框窗口的拖动：在「✥ 移动」或品牌栏上按下就开始跟手，松开即停。
; 依据是实测：Static 的 STN_CLICKED 在 WM_LBUTTONDOWN（按下）时就发出，
; 所以回调进来时按键还按着，可以直接进入自己的跟随循环。
; 不用 WM_NCLBUTTONDOWN(HTCAPTION) 交给系统：无 WS_CAPTION 的窗口上它不会启动移动。
!macro QZ_WINDOW_MOVE
  ; 注意：System::Call 里的 r0 是 $0（普通变量），R0 才是 $R0，写错指针就是空
  ; $R0 结构体缓冲：先当 RECT(16B) 读窗口位置，再当 POINT(8B) 读光标
  System::Alloc 16
  Pop $R0
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, p R0)'
  System::Call '*$R0(i .R1, i .R2, i .R3, i .R4)'
  System::Call 'user32::GetCursorPos(p R0)'
  System::Call '*$R0(i .R5, i .R6)'
  ; 抓取点偏移：窗口左上角相对光标的位置，保证开始移动时窗口不跳
  IntOp $R1 $R5 - $R1
  IntOp $R2 $R6 - $R2
  StrCpy $R7 0
  ${Do}
    System::Call 'user32::GetCursorPos(p R0)'
    System::Call '*$R0(i .R5, i .R6)'
    IntOp $R3 $R5 - $R1
    IntOp $R4 $R6 - $R2
    ; 0x15 = SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i R3, i R4, i 0, i 0, i 0x15)'
    ; 拖动期间必须泵消息，否则窗口在拖动中不重绘、看着像卡死
    System::Call 'user32::PeekMessage(p $MsgBuf, p 0, i 0, i 0, i 1) i .R9'
    ${If} $R9 != 0
      System::Call 'user32::TranslateMessage(p $MsgBuf)'
      System::Call 'user32::DispatchMessage(p $MsgBuf)'
    ${EndIf}
    ; 光标左键仍按住（0x8000）就继续跟；松开即停
    System::Call 'user32::GetAsyncKeyState(i 1) i .R8'
    IntOp $R8 $R8 & 0x8000
    ${If} $R8 == 0
      ${ExitDo}
    ${EndIf}
    IntOp $R7 $R7 + 1
    ${If} $R7 > 6000
      ${ExitDo}
    ${EndIf}
    Sleep 8
  ${Loop}
  System::Free $R0
!macroend

; 安装器与卸载器各包一层：卸载器里的 Call 只认 un. 前缀的函数
Function StartWindowMove
  !insertmacro QZ_WINDOW_MOVE
FunctionEnd

Function un.StartWindowMove
  !insertmacro QZ_WINDOW_MOVE
FunctionEnd

Function OnMove
  Call StartWindowMove
FunctionEnd

Function OnCancel
  ; 注意：在 nsDialogs 的页面回调里直接 Quit 是无效的——页面函数不会返回，向导继续跑。
  ; 必须把「取消」交回给向导处理（IDCANCEL = 2），它才会走正常的关闭流程。
  SendMessage $HWNDPARENT 0x0111 2 0
FunctionEnd

; 查看 / 返回协议视图：都在同一个 Page 内切视图，不触发向导翻页
Function OnAgree
  Call ShowAgreementView
  System::Call 'user32::UpdateWindow(p $HWNDPARENT)'
FunctionEnd

Function OnAgreeBack
  Call ShowInstallView
  System::Call 'user32::UpdateWindow(p $HWNDPARENT)'
FunctionEnd

Function OnAbort
  ; 进度阶段取消：交给向导走取消流程（Quit 在页面回调里无效）
  SendMessage $HWNDPARENT 0x0111 2 0
FunctionEnd

Function OnInstall
  ; 门禁：必须先勾选「我已知晓并同意」才能开始安装
  ${NSD_GetState} $vCheckAgree $0
  ${If} $0 != 1
    MessageBox MB_OK|MB_ICONEXCLAMATION "请先勾选「我已知晓并同意」用户协议与隐私政策，再开始安装。"
    Return
  ${EndIf}

  ${NSD_GetText} $vDirEdit $InstDirValue
  ${If} $InstDirValue == ""
    ; 个别环境读不到 Edit 文本，回退到初始安装目录，避免流程中断
    StrCpy $InstDirValue $INSTDIR
  ${EndIf}
  StrCpy $INSTDIR $InstDirValue

  ${NSD_GetState} $vCheckDesktop $0
  ${If} $0 == 1
    StrCpy $WantDesktop 1
  ${Else}
    StrCpy $WantDesktop 0
  ${EndIf}

  ${NSD_GetState} $vCheckRun $0
  ${If} $0 == 1
    StrCpy $WantRun 1
  ${Else}
    StrCpy $WantRun 0
  ${EndIf}

  Call ShowProgressView
  System::Call 'user32::UpdateWindow(p $HWNDPARENT)'
  ; 触发页面 leave，进入真实安装流程
  SendMessage $HWNDPARENT 0x0111 1 0
FunctionEnd

Function OnFinish
  ${NSD_GetState} $vRun $0
  ${If} $0 == 1
    StrCpy $WantLaunch 1
  ${Else}
    StrCpy $WantLaunch 0
  ${EndIf}
  StrCpy $View "closing"
  SendMessage $HWNDPARENT 0x0111 1 0
FunctionEnd

; ---------------- 安装主流程 ----------------
Function PageLeave
  ${If} $View == "install"
    ; 未点「立即安装」，直接放行会导致空转，这里取消离开
    Abort
  ${ElseIf} $View == "agreement"
    ; 协议视图只是页内切换，绝不能翻页
    Abort
  ${ElseIf} $View == "progress"
    Call DoInstall
    ${If} $R4 == 1
      ; 安装被中止（应用没能退出 / exe 一直被占用）：直接收掉安装器
      SendMessage $HWNDPARENT 0x0111 2 0
      Abort
    ${EndIf}
    Call ShowDoneView
    System::Call 'user32::UpdateWindow(p $HWNDPARENT)'
    Abort
  ${ElseIf} $View == "done"
    ; 装完后必须停在这里等「完成」：鼠标抬起消息可能重复投递一次 IDOK，
    ; 不拦住的话向导会直接翻页退出，用户看不到完成页、也没法取消启动
    Abort
  ${EndIf}
  ; closing：允许离开
FunctionEnd

Function TickProgress
  ; 消息检查点：PeekMessage 会让线程处理掉挂起的「发送消息」，系统据此认为 UI 还活着，
  ; 否则安装期间标题会变成「(未响应)」。这里先把积压的鼠标消息丢掉（避免装完瞬间被
  ; 「迟到的点击」误触发），再走一次 PM_NOREMOVE 检查点，不派发任何窗口动作。
  System::Call 'user32::PeekMessage(p $MsgBuf, p 0, i 0x0200, i 0x020E, i 1) i .r9'
  System::Call 'user32::PeekMessage(p $MsgBuf, p 0, i 0, i 0, i 0) i .r9'

  IntOp $0 $ProgressCount * 100
  IntOp $0 $0 / $ProgressTotal
  ${If} $0 != $ProgressPct
    StrCpy $ProgressPct $0
    SendMessage $vPb ${PBM_SETPOS} $ProgressPct 0
    ${NSD_SetText} $vPercent "$ProgressPct%"
    System::Call 'user32::InvalidateRect(p $vPb, p 0, i 1)'
    System::Call 'user32::UpdateWindow(p $vPb)'
  ${EndIf}
FunctionEnd

Function SetStatus
  ; 入参 $R7 = 文案
  ${NSD_SetText} $vStatus "$R7"
  System::Call 'user32::UpdateWindow(p $vStatus)'
FunctionEnd

Function DoInstall
  ; $R4 = 1 表示安装被中止（文件始终被占用），由 PageLeave 负责收尾
  StrCpy $R4 0
  StrCpy $R7 "正在关闭已运行的 ${APP_NAME}…"
  Call SetStatus
  ; /T 连子进程一起结束（Electron 的 GPU/渲染进程同名同属一棵树）
  nsExec::Exec 'taskkill /F /T /IM "${APP_EXE}"'
  Pop $0
  ; 旧版 exe 名（productName 时代）也要结束，否则覆盖升级时旧文件删不掉
  nsExec::Exec 'taskkill /F /T /IM "QizuoToolbox.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "Qizuo Toolbox.exe"'
  Pop $0

  ; 关键：进程结束不等于文件解锁。250MB 的 exe 释放映射要几百毫秒到数秒，
  ; 抢着写就会弹「不能打开要写入的文件」，所以这里轮询：能独占写打开才算解锁。
  StrCpy $R5 0
  ${If} ${FileExists} "$INSTDIR\${APP_EXE}"
    ${Do}
      ClearErrors
      FileOpen $9 "$INSTDIR\${APP_EXE}" a
      ${IfNot} ${Errors}
        FileClose $9
        ${ExitDo}
      ${EndIf}
      Sleep 300
      IntOp $R5 $R5 + 1
    ${LoopUntil} $R5 >= 20
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\${APP_EXE}"
    ClearErrors
    FileOpen $9 "$INSTDIR\${APP_EXE}" a
    ${If} ${Errors}
      ; 6 秒还锁着：多半是用户又手动启动了应用，说清楚比弹 NSIS 的写入错误好
      MessageBox MB_OK|MB_ICONEXCLAMATION "请先退出正在运行的 ${APP_NAME}，再重新运行安装程序。$\r$\n$\r$\n如果任务管理器里还有残留进程，也请一并结束。"
      StrCpy $R4 1
      Return
    ${Else}
      FileClose $9
    ${EndIf}
  ${EndIf}

  StrCpy $R7 "正在解压应用文件…"
  Call SetStatus

  CreateDirectory "$INSTDIR"
  !insertmacro QZ_EXTRACT_ALL

  StrCpy $R7 "正在写入快捷方式与注册表…"
  Call SetStatus
  Call CreateShortcutsAndRegistry

  StrCpy $ProgressPct 100
  SendMessage $vPb ${PBM_SETPOS} 100 0
  ${NSD_SetText} $vPercent "100%"
  StrCpy $R7 "安装完成"
  Call SetStatus
FunctionEnd

Function CreateShortcutsAndRegistry
  ; 桌面快捷方式
  ${If} $WantDesktop == 1
    CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  ${EndIf}

  ; 开始菜单
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0

  ; 覆盖升级：清掉 electron-builder 时代（productName 命名）留下的旧快捷方式与旧安装根目录，
  ; 否则开始菜单里会同时挂着两个同名/近名入口
  Delete "$SMPROGRAMS\Qizuo Toolbox.lnk"
  RMDir /r "$SMPROGRAMS\Qizuo Toolbox"
  Delete "$DESKTOP\Qizuo Toolbox.lnk"
  RMDir /r "$LOCALAPPDATA\Programs\Qizuo Toolbox"
  ; 历史 exe 名（250MB 各一份），换名升级后不要留两份
  Delete "$INSTDIR\QizuoToolbox.exe"
  Delete "$INSTDIR\Qizuo Toolbox.exe"

  ; 卸载器
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; 安装信息（覆盖升级用）
  WriteRegStr HKCU "${INSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${INSTALL_KEY}" "Version" "${APP_VERSION}"

  ; 「应用和功能」条目
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  ; 刷新开始菜单缓存：StartMenuExperienceHost 会缓存「所有应用」列表，不重启的话
  ; 新装的快捷方式在开始菜单里根本看不到（该进程会被自动拉起，中断约 1-2 秒）
  nsExec::Exec '"$SYSDIR\taskkill.exe" /f /im StartMenuExperienceHost.exe'
  Pop $0
FunctionEnd

; 安装器不做事，全部逻辑在 PageLeave 内完成
Section "-Install"
SectionEnd

; ---------------- 页面结束：启动应用 ----------------
Function .onInstSuccess
  ${If} $WantLaunch == 1
    ${If} ${FileExists} "$INSTDIR\${APP_EXE}"
      Exec '"$INSTDIR\${APP_EXE}"'
    ${EndIf}
  ${EndIf}
FunctionEnd

; ================= 卸载器 =================
; 自绘卸载界面（确认 / 进度 / 完成）：与安装页同一套品牌视觉、同一套控件与尺寸。
; 关键：UninstPage custom 的回调函数名必须带 un. 前缀。历史上写成安装器函数名时，
; NSIS 会把页面注册到安装器那张函数表里，卸载器启动后页面被静默跳过（只看到一闪）。
UninstPage custom un.UninstPageShow un.UninstPageLeave

Function un.onInit
  StrCpy $LANGUAGE 2052
  InitPluginsDir
  ; 卸载界面位图（与安装器同一套，随卸载器一起打包到插件目录）
  File /oname=$PLUGINSDIR\brand.bmp "${__FILEDIR__}\ui\brand.bmp"
  File /oname=$PLUGINSDIR\btn-uninstall.bmp "${__FILEDIR__}\ui\btn-uninstall.bmp"
  File /oname=$PLUGINSDIR\btn-cancel.bmp "${__FILEDIR__}\ui\btn-cancel.bmp"
  File /oname=$PLUGINSDIR\btn-finish.bmp "${__FILEDIR__}\ui\btn-finish.bmp"

  ; 消息检查点缓冲区 + 关掉幽灵化（删几百 MB 文件时 UI 线程会短暂不响应）
  System::Alloc 32
  Pop $MsgBuf
  System::Call 'user32::DisableProcessWindowsGhosting()'

  StrCpy $uView "confirm"

  ; 卸载器窗口经常被主应用窗口压在底下，先把窗口抢到前台
  BringToFront
  ; 只调 BringToFront 在部分系统上抢不到前台焦点，再顶到最上层后复位
  ${If} $HWNDPARENT != 0
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p -1, i 0, i 0, i 0, i 0, i 0x43)'
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p -2, i 0, i 0, i 0, i 0, i 0x43)'
  ${EndIf}
FunctionEnd

; 隐藏原生按钮条（自绘位图按钮是唯一交互入口）
Function un.HideWizardChrome
  GetDlgItem $0 $HWNDPARENT 1
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
FunctionEnd

Function un.UninstPageShow
  nsDialogs::Create ${PAGE_W} ${PAGE_H}
  Pop $uDialog
  ${If} $uDialog == error
    Abort
  ${EndIf}
  ; 与安装页同样的处理：尺寸修正 + 去掉系统标题栏（顶部由品牌栏 + 自绘入口承担）
  System::Call 'user32::SetWindowPos(p $uDialog, p 0, i 0, i 0, i ${PAGE_W}, i ${PAGE_H}, i 0x14)'
  System::Call 'user32::GetWindowLong(p $HWNDPARENT, i -16) i .r1'
  IntOp $1 $1 & 0xFF3FFFFF
  System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -16, i r1)'
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i ${PAGE_W}, i ${PAGE_H}, i 0x26)'

  !insertmacro QZ_Brand $uBrand
  ; 品牌栏也可以直接按住拖动
  ${NSD_OnClick} $uBrand un.OnMove

  ; 与安装页一致：自绘「✥ 移动」与「✕」（无边框窗口没有系统标题栏）
  nsDialogs::CreateControl "STATIC" 0x50000102 0 544 10 68 20 "✥ 移动"
  Pop $uMove
  SetCtlColors $uMove ${C_MUTED} ${C_PAGE}
  CreateFont $R9 "Microsoft YaHei" 9 400
  SendMessage $uMove ${WM_SETFONT} $R9 1
  ${NSD_OnClick} $uMove un.OnMove

  nsDialogs::CreateControl "STATIC" 0x50000101 0 620 8 24 24 "✕"
  Pop $uClose
  SetCtlColors $uClose ${C_MUTED} ${C_PAGE}
  CreateFont $R9 "Microsoft YaHei" 11 400
  SendMessage $uClose ${WM_SETFONT} $R9 1
  ${NSD_OnClick} $uClose un.OnUninstCancel

  ; ===== 确认视图 =====
  !insertmacro QZ_Label $uTitle "卸载 ${APP_NAME}" ${CX} 50 400 34 17 700 ${C_TITLE}
  !insertmacro QZ_Label $uSub "确认后会彻底移除，以下内容都会被清理。" ${CX} 88 420 22 9 400 ${C_SUB}
  !insertmacro QZ_Label $uInfo "· 安装目录与全部程序文件（约 370 MB）$\r$\n· 开始菜单与桌面快捷方式$\r$\n· 开机自启登录项与注册表信息$\r$\n· %APPDATA%\Qizuo Toolbox 中的配置与缓存" ${CX} 126 420 98 9 400 ${C_TEXT}
  !insertmacro QZ_Label $uPath "安装位置   $INSTDIR" ${CX} 236 420 20 8 400 ${C_MUTED}

  ${NSD_CreateBitmap} 416 338 126 38 ""
  Pop $uBtnUninstall
  ${NSD_SetImage} $uBtnUninstall "$PLUGINSDIR\btn-uninstall.bmp" $R8
  ${NSD_OnClick} $uBtnUninstall un.OnUninstallClick

  ${NSD_CreateBitmap} 552 338 84 38 ""
  Pop $uBtnCancel
  ${NSD_SetImage} $uBtnCancel "$PLUGINSDIR\btn-cancel.bmp" $R8
  ${NSD_OnClick} $uBtnCancel un.OnUninstCancel

  ; ===== 进度视图 =====
  !insertmacro QZ_Label $uProgTitle "正在卸载 ${APP_NAME}" ${CX} 50 400 34 17 700 ${C_TITLE}
  !insertmacro QZ_Label $uProgSub "正在移除文件与设置，请稍候…" ${CX} 88 420 22 9 400 ${C_SUB}

  nsDialogs::CreateControl "msctls_progress32" 0x50000001 0 ${CX} 150 424 12 ""
  Pop $uPb
  System::Call 'uxtheme::SetWindowTheme(p $uPb, w "", w "")'
  SendMessage $uPb ${PBM_SETRANGE} 0 "0x00640000"
  SendMessage $uPb ${PBM_SETBARCOLOR} 0 0xF14C6C
  SendMessage $uPb ${PBM_SETBKCOLOR} 0 0xEAE0E0

  !insertmacro QZ_Label $uStatus "正在准备卸载…" ${CX} 172 320 20 9 400 ${C_TEXT}
  !insertmacro QZ_Label $uPct "0%" 566 172 70 20 9 400 ${C_ACCENT}

  ; ===== 完成视图 =====
  !insertmacro QZ_Label $uDoneTitle "卸载完成" ${CX} 50 400 34 17 700 ${C_TITLE}
  !insertmacro QZ_Label $uDoneInfo "✓  ${APP_NAME} 已从你的电脑移除。" ${CX} 108 400 24 10 400 ${C_TEXT}

  ${NSD_CreateBitmap} 510 338 126 38 ""
  Pop $uBtnFinish
  ${NSD_SetImage} $uBtnFinish "$PLUGINSDIR\btn-finish.bmp" $R8
  ${NSD_OnClick} $uBtnFinish un.OnUninstFinish

  Call un.ShowConfirmView
  Call un.HideWizardChrome
  System::Call 'user32::RedrawWindow(p $HWNDPARENT, p 0, p 0, i 0x185)'
  nsDialogs::Show
FunctionEnd

Function un.HideAllViews
  ShowWindow $uTitle ${SW_HIDE}
  ShowWindow $uSub ${SW_HIDE}
  ShowWindow $uInfo ${SW_HIDE}
  ShowWindow $uPath ${SW_HIDE}
  ShowWindow $uBtnUninstall ${SW_HIDE}
  ShowWindow $uBtnCancel ${SW_HIDE}
  ShowWindow $uProgTitle ${SW_HIDE}
  ShowWindow $uProgSub ${SW_HIDE}
  ShowWindow $uPb ${SW_HIDE}
  ShowWindow $uStatus ${SW_HIDE}
  ShowWindow $uPct ${SW_HIDE}
  ShowWindow $uDoneTitle ${SW_HIDE}
  ShowWindow $uDoneInfo ${SW_HIDE}
  ShowWindow $uBtnFinish ${SW_HIDE}
FunctionEnd

Function un.ShowConfirmView
  Call un.HideAllViews
  ShowWindow $uTitle ${SW_SHOW}
  ShowWindow $uSub ${SW_SHOW}
  ShowWindow $uInfo ${SW_SHOW}
  ShowWindow $uPath ${SW_SHOW}
  ShowWindow $uBtnUninstall ${SW_SHOW}
  ShowWindow $uBtnCancel ${SW_SHOW}
  StrCpy $uView "confirm"
FunctionEnd

Function un.ShowProgressView
  Call un.HideAllViews
  ShowWindow $uProgTitle ${SW_SHOW}
  ShowWindow $uProgSub ${SW_SHOW}
  ShowWindow $uPb ${SW_SHOW}
  ShowWindow $uStatus ${SW_SHOW}
  ShowWindow $uPct ${SW_SHOW}
  ; 只 ShowWindow 的话 Static 不会重绘，必须重设文本触发 WM_PAINT
  ${NSD_SetText} $uProgTitle "正在卸载 ${APP_NAME}"
  ${NSD_SetText} $uProgSub "正在移除文件与设置，请稍候…"
  ${NSD_SetText} $uStatus "正在准备卸载…"
  ${NSD_SetText} $uPct "0%"
  StrCpy $uView "progress"
FunctionEnd

Function un.ShowDoneView
  Call un.HideAllViews
  ShowWindow $uDoneTitle ${SW_SHOW}
  ShowWindow $uDoneInfo ${SW_SHOW}
  ShowWindow $uBtnFinish ${SW_SHOW}
  ${NSD_SetText} $uDoneTitle "卸载完成"
  ${NSD_SetText} $uDoneInfo "✓  ${APP_NAME} 已从你的电脑移除。"
  StrCpy $uView "done"
FunctionEnd

; ---------------- 交互 ----------------
Function un.OnUninstallClick
  Call un.ShowProgressView
  System::Call 'user32::UpdateWindow(p $HWNDPARENT)'
  ; 触发页面 leave，真正的卸载在 un.UninstPageLeave 里做
  SendMessage $HWNDPARENT 0x0111 1 0
FunctionEnd

Function un.OnUninstCancel
  ; 同安装器：页面回调里 Quit 无效，交给向导处理取消
  SendMessage $HWNDPARENT 0x0111 2 0
FunctionEnd

Function un.OnMove
  Call un.StartWindowMove
FunctionEnd

Function un.OnUninstFinish
  StrCpy $uView "closing"
  SendMessage $HWNDPARENT 0x0111 1 0
FunctionEnd

Function un.UninstPageLeave
  ${If} $uView == "confirm"
    ; 没点「卸载」，不放行
    Abort
  ${ElseIf} $uView == "progress"
    Call un.DoUninstall
    Call un.ShowDoneView
    System::Call 'user32::UpdateWindow(p $HWNDPARENT)'
    Abort
  ${EndIf}
  ; closing：允许离开，随后卸载器自行退出
FunctionEnd

; ---------------- 进度辅助 ----------------
Function un.Pump
  System::Call 'user32::PeekMessage(p $MsgBuf, p 0, i 0x0200, i 0x020E, i 1) i .r9'
  System::Call 'user32::PeekMessage(p $MsgBuf, p 0, i 0, i 0, i 0) i .r9'
FunctionEnd

Function un.SetStatus
  ${NSD_SetText} $uStatus "$R7"
  System::Call 'user32::UpdateWindow(p $uStatus)'
  Call un.Pump
FunctionEnd

Function un.SetPct
  SendMessage $uPb ${PBM_SETPOS} $R6 0
  ${NSD_SetText} $uPct "$R6%"
  System::Call 'user32::InvalidateRect(p $uPb, p 0, i 1)'
  System::Call 'user32::UpdateWindow(p $uPb)'
  Call un.Pump
FunctionEnd

; ---------------- 卸载主流程 ----------------
Function un.DoUninstall
  StrCpy $R6 5
  StrCpy $R7 "正在关闭正在运行的 ${APP_NAME}…"
  Call un.SetStatus
  Call un.SetPct
  ; 兼容旧版 exe 名（productName 时代叫 Qizuo Toolbox.exe），两个都结束掉
  nsExec::Exec 'taskkill /F /IM "${APP_EXE}"'
  Pop $0
  nsExec::Exec 'taskkill /F /IM "QizuoToolbox.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /IM "Qizuo Toolbox.exe"'
  Pop $0
  Sleep 300

  ; 关键：当前目录必须先离开 $INSTDIR，否则末尾删不掉安装目录自身（会留个空文件夹）
  SetOutPath $TEMP

  StrCpy $R6 25
  StrCpy $R7 "正在删除快捷方式与注册表信息…"
  Call un.SetStatus
  Call un.SetPct

  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APP_NAME}"
  ; 旧版本（直接放在 Programs 根下）留下的同名快捷方式
  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\卸载 ${APP_NAME}.lnk"
  ; electron-builder 时代（用 productName 命名）留下的快捷方式与开始菜单分组
  Delete "$SMPROGRAMS\Qizuo Toolbox.lnk"
  RMDir /r "$SMPROGRAMS\Qizuo Toolbox"
  Delete "$DESKTOP\Qizuo Toolbox.lnk"

  ; 开机自启登录项：AutostartService 用 setLoginItemSettings 写进 HKCU Run，
  ; 值名取 exe 名（QizuoToolbox），卸载器不会自动清，必须逐个显式删
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "QizuoToolbox"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Qizuo Toolbox"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_NAME}"
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "QizuoToolbox"
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "Qizuo Toolbox"
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_NAME}"

  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "${INSTALL_KEY}"

  StrCpy $R6 50
  StrCpy $R7 "正在删除用户数据…"
  Call un.SetStatus
  Call un.SetPct
  ; 用户数据（配置 + 索引缓存，安装后可达数百 MB）
  RMDir /r "${DATA_DIR}"

  StrCpy $R6 70
  StrCpy $R7 "正在删除安装目录…"
  Call un.SetStatus
  Call un.SetPct
  ; 旧版安装根目录（%LOCALAPPDATA%\Programs\Qizuo Toolbox）
  RMDir /r "$LOCALAPPDATA\Programs\Qizuo Toolbox"
  RMDir /r "$INSTDIR"

  ; NSIS 卸载器运行前会把自己复制到 %TEMP%\~nsu.tmp 再启动，退出时这份副本
  ; 因文件被自身占用常常删不掉（残留 Un_A.exe）。留个后台批处理，等本进程结束后
  ; 反复重试删除，删干净后再把批处理与 VBS 自己删掉。
  FileOpen $9 "$TEMP\~qizuo-uninst-clean.bat" w
  FileWrite $9 "@echo off$\r$\n"
  ; cmd 的初始工作目录就在 ~nsu.tmp 里，不先切走的话 rmdir 永远失败（自己占着自己）
  FileWrite $9 'cd /d "%TEMP%"$\r$\n'
  ; 先等约 2 秒：卸载器进程没完全退出前，%TEMP%\~nsu.tmp 里的自副本一直被占用。
  ; 用 waitfor 的 /t 超时当 sleep：不联网，比借 ping 127.0.0.1 拖时间干净。
  FileWrite $9 "waitfor /t 2 qizuoUninstallDelay >nul 2>&1$\r$\n"
  FileWrite $9 "set /a n=0$\r$\n"
  FileWrite $9 ":retry$\r$\n"
  FileWrite $9 'rmdir /s /q "$INSTDIR" >nul 2>&1$\r$\n'
  FileWrite $9 'rmdir /s /q "${DATA_DIR}" >nul 2>&1$\r$\n'
  FileWrite $9 'rmdir /s /q "$TEMP\~nsu.tmp" >nul 2>&1$\r$\n'
  FileWrite $9 'if exist "$INSTDIR" goto cont$\r$\n'
  FileWrite $9 'if exist "${DATA_DIR}" goto cont$\r$\n'
  FileWrite $9 'if exist "$TEMP\~nsu.tmp" goto cont$\r$\n'
  FileWrite $9 "goto done$\r$\n"
  FileWrite $9 ":cont$\r$\n"
  FileWrite $9 "set /a n+=1$\r$\n"
  FileWrite $9 "if %n% geq 60 goto done$\r$\n"
  FileWrite $9 "waitfor /t 1 qizuoCleanupDelay >nul 2>&1$\r$\n"
  FileWrite $9 "goto retry$\r$\n"
  FileWrite $9 ":done$\r$\n"
  FileWrite $9 '(goto) 2>nul & del "%~f0" & del "$TEMP\~qizuo-clean.vbs"$\r$\n'
  FileClose $9

  ; 用 VBS 的 Run(..., 0, False) 以「隐藏窗口 + 不等待」方式启动批处理：
  ; 直接 Exec cmd.exe 会弹出黑框，重试期间一直亮着很难看
  StrCpy $0 'CreateObject("WScript.Shell").Run """$TEMP\~qizuo-uninst-clean.bat""", 0, False'
  FileOpen $8 "$TEMP\~qizuo-clean.vbs" w
  FileWrite $8 "$0$\r$\n"
  FileClose $8
  nsExec::Exec '"$SYSDIR\wscript.exe" //nologo "$TEMP\~qizuo-clean.vbs"'
  Pop $0

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  nsExec::Exec '"$SYSDIR\taskkill.exe" /f /im StartMenuExperienceHost.exe'
  Pop $0

  StrCpy $R6 100
  StrCpy $R7 "卸载完成"
  Call un.SetStatus
  Call un.SetPct
FunctionEnd

; 卸载动作全部在 un.UninstPageLeave 内完成（与安装器同一套页面切换机制），
; 这里留一个空 Section 只是为了 NSIS 能生成卸载器。
; 交互模式：真正的卸载在 un.UninstPageLeave 里做完（$uView 被置成 done / closing）。
; 静默模式（/S，应用内「确认卸载」走这条）不显示任何页面、页面回调根本不执行，
; 必须在这里兜住，否则表现为「点了卸载没反应、卸载后东西还在」。
Section "Uninstall"
  ${If} $uView != "done"
  ${AndIf} $uView != "closing"
    Call un.DoUninstall
  ${EndIf}
SectionEnd
