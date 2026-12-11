; Installer for the Danmaku OBS plugin (Inno Setup 6). Build it with: Package.ps1 -Installer
; Normal OBS reads plugins from C:\ProgramData\obs-studio\plugins\<name>.
; Portable OBS reads them from <OBS folder>\plugins\<name> instead (OBS frontend/plugin-manager/PluginModuleLoader_Windows.cpp),
; so the first page asks which OBS to install into.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\release\danmaku"
#endif
#ifndef OutputDir
  #define OutputDir "..\release"
#endif

[Setup]
AppId={{CE6A6D22-4A04-4E1C-9598-343A20958D7E}
AppName=Danmaku by futao
AppVersion={#AppVersion}
AppVerName=Danmaku by futao {#AppVersion}
AppPublisher=YuiFutao
AppPublisherURL=https://github.com/YuiFutao/Danmaku
AppSupportURL=https://github.com/YuiFutao/Danmaku/issues
DefaultDirName={commonappdata}\obs-studio\plugins\danmaku
DisableDirPage=yes
DisableProgramGroupPage=yes
; C:\ProgramData lets standard users create folders, so admin rights are not needed by default.
; 0.1.0 was installed in admin mode: UsePreviousPrivileges (default yes, works with "dialog") makes
; updates over it keep admin mode without asking, because a standard user cannot overwrite its files.
; A new install shows Inno Setup's "for me only / for all users" dialog; either choice works.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
UsePreviousPrivileges=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=danmaku-{#AppVersion}-windows-x64-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=Danmaku by futao
CloseApplications=no

[Languages]
Name: "ja"; MessagesFile: "compiler:Languages\Japanese.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
ja.WhereCaption=入れる先のOBS
ja.WhereDescription=どのOBSに入れますか？
ja.WhereSub=分からない場合は「通常のOBS」を選んでください。OBSをCドライブ以外に入れた場合も、インストーラーで入れたなら「通常のOBS」です。
ja.WhereNormal=通常のOBS（インストーラーで入れたOBS）
ja.WherePortable=ポータブル版のOBS（フォルダを選ぶ）
ja.PortableCaption=ポータブル版OBSのフォルダ
ja.PortableDescription=OBSのフォルダを選んでください。
ja.PortableSub=bin フォルダがある、一番上のフォルダを選びます（例：D:\obs-studio）。プラグインはその中の plugins\danmaku に入ります。
ja.NotObsFolder=このフォルダにはOBSが見つかりません（bin\64bit\obs64.exe がありません）。OBSの一番上のフォルダを選んでください。
ja.NotPortable=このOBSはポータブル版ではないようです（portable_mode.txt などがありません）。「通常のOBS」を選んでください。%n%nポータブル版として起動している場合だけ「はい」を押してください。
ja.ObsRunning=OBSが起動しています。OBSを閉じてから「再試行」を押してください。
en.WhereCaption=Which OBS
en.WhereDescription=Which OBS do you want to install into?
en.WhereSub=If you are not sure, choose the normal OBS. OBS installed with its installer is the normal OBS, even outside drive C.
en.WhereNormal=Normal OBS (installed with its installer)
en.WherePortable=Portable OBS (choose its folder)
en.PortableCaption=Portable OBS folder
en.PortableDescription=Choose the OBS folder.
en.PortableSub=Choose the top folder that contains the bin folder (for example D:\obs-studio). The plugin goes into plugins\danmaku inside it.
en.NotObsFolder=OBS was not found in this folder (no bin\64bit\obs64.exe). Choose the top folder of OBS.
en.NotPortable=This OBS does not look portable (no portable_mode.txt or similar). Choose the normal OBS.%n%nPress Yes only if you start this OBS in portable mode.
en.ObsRunning=OBS is running. Close OBS, then press Retry.

[InstallDelete]
; Remove files from an older version (for example renamed overlay files) before copying the new ones.
Type: filesandordirs; Name: "{app}\data"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[UninstallDelete]
; The folder may have existed before the first install (for example a hand-copied plugin); remove it when empty.
Type: dirifempty; Name: "{app}"

[Code]
var
  WherePage: TInputOptionWizardPage;
  PortablePage: TInputDirWizardPage;

function ObsRunning: Boolean;
var
  Locator, Service, Found: Variant;
begin
  Result := False;
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Service := Locator.ConnectServer('.', 'root\cimv2');
    Found := Service.ExecQuery('SELECT ProcessId FROM Win32_Process WHERE Name = ''obs64.exe''');
    Result := Found.Count > 0;
  except
    Result := False; { cannot tell: do not block the install }
  end;
end;

{ Ask until OBS is closed. Returns False if the user gives up. }
function WaitForObsClosed: Boolean;
begin
  Result := True;
  while ObsRunning do
    if SuppressibleMsgBox(CustomMessage('ObsRunning'), mbError, MB_RETRYCANCEL, IDCANCEL) <> IDRETRY then { silent installs stop instead of waiting forever }
    begin
      Result := False;
      exit;
    end;
end;

function InitializeSetup: Boolean;
begin
  Result := WaitForObsClosed;
end;

function InitializeUninstall: Boolean;
begin
  Result := WaitForObsClosed;
end;

procedure InitializeWizard;
begin
  WherePage := CreateInputOptionPage(wpWelcome, CustomMessage('WhereCaption'), CustomMessage('WhereDescription'),
    CustomMessage('WhereSub'), True, False);
  WherePage.Add(CustomMessage('WhereNormal'));
  WherePage.Add(CustomMessage('WherePortable'));
  WherePage.SelectedValueIndex := StrToIntDef(GetPreviousData('Where', '0'), 0);

  PortablePage := CreateInputDirPage(WherePage.ID, CustomMessage('PortableCaption'), CustomMessage('PortableDescription'),
    CustomMessage('PortableSub'), False, '');
  PortablePage.Add('');
  PortablePage.Values[0] := GetPreviousData('PortableDir', '');
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = PortablePage.ID) and (WherePage.SelectedValueIndex <> 1);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Dir: String;
begin
  Result := True;
  if CurPageID = WherePage.ID then
  begin
    if WherePage.SelectedValueIndex = 0 then
      WizardForm.DirEdit.Text := ExpandConstant('{commonappdata}\obs-studio\plugins\danmaku');
  end
  else if CurPageID = PortablePage.ID then
  begin
    Dir := RemoveBackslashUnlessRoot(PortablePage.Values[0]);
    if not FileExists(AddBackslash(Dir) + 'bin\64bit\obs64.exe') then
    begin
      MsgBox(CustomMessage('NotObsFolder'), mbError, MB_OK);
      Result := False;
      exit;
    end;
    { OBS reads <folder>\plugins only in portable mode, which one of these files (or --portable) turns on (frontend/obs-main.cpp). }
    if not (FileExists(AddBackslash(Dir) + 'portable_mode') or FileExists(AddBackslash(Dir) + 'obs_portable_mode') or
            FileExists(AddBackslash(Dir) + 'portable_mode.txt') or FileExists(AddBackslash(Dir) + 'obs_portable_mode.txt')) then
      if MsgBox(CustomMessage('NotPortable'), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) <> IDYES then
      begin
        Result := False;
        exit;
      end;
    WizardForm.DirEdit.Text := AddBackslash(Dir) + 'plugins\danmaku';
  end
  else if CurPageID = wpReady then
    Result := WaitForObsClosed;
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'Where', IntToStr(WherePage.SelectedValueIndex));
  SetPreviousData(PreviousDataKey, 'PortableDir', PortablePage.Values[0]);
end;
