# Windows版プラグインの組み立て

## 必要なもの

- Visual Studio 2022 Build Tools（C++のビルドツール）
- Windows SDK 10.0.26100
- CMake 3.28以上（VS2022 Build Tools付属のものを使用）
- Git
- Node.js（試験用）
- Inno Setup 6（インストーラーを作る場合）

## 組み立て

ソースは英数字だけのパスに置きます。日本語を含むパスではCMakeの設定が異常終了することがあります。

リポジトリのルートで試験を実行します。

```powershell
node --test (Get-ChildItem tests -Filter *.test.cjs).FullName
```

`plugin` フォルダで、VS2022 Build Tools付属のCMakeを使って実行します。

```powershell
cmake --preset windows-x64
cmake --build build_x64 --config RelWithDebInfo
./Package.ps1
```

初回の設定時に、OBSのソースと依存物を `plugin/.deps` に取得します。
組み立てたプラグインは `plugin/release/danmaku` にまとまります。

インストーラーを作る場合は `plugin` フォルダで `./Package.ps1 -Installer` を実行します。
出力先は `plugin/release/danmaku-<版>-windows-x64-setup.exe` です。
