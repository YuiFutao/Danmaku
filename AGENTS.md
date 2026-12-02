# 開発時の指示

- OBSのブラウザソースで動くオーバーレイ。ほかのソフトに依存させない。ビルド工程は無し。
- 表示は `overlay/`、試験は `tests/`、一時ファイルは `.tmp/`（コミットしない）。
- Twitchアプリは専用の「Danmaku by futao」（devtooldevで2026-12-01に登録、種類は「公開」、Client ID `f85o0189qmvgo3qavmmxuk411uscmh`）。Client IDをほかのツールと共用しない（Twitchの規則）。権限は `user:read:chat` だけにする。
- OBSのローカルファイルは全て `http://absolute` の同じ保存領域を使う。保存する名前は `danmaku.` で始め、Streamer Queueの `streamer-queue.` と衝突させない。
- コードを変えたら `node --test tests/*.test.cjs` を実行する。見た目は `?demo=1` をヘッドレスのブラウザで撮影して確かめる。
- OBSプラグイン版（`plugin/`）は、C言語でブラウザソースを包むだけの薄い部品。中身は `overlay/` をそのまま `data/overlay` に入れる。Qtは使わない。
- 組み立て: `plugin/` で VS2022 BuildTools の cmake を使い `--preset windows-x64` → `--build build_x64 --config RelWithDebInfo`。配置は `Package.ps1`（`-Install` で `C:\ProgramData\obs-studio\plugins\danmaku`）。
- インストーラーは `Package.ps1 -Installer`（Inno Setup 6、`plugin/installer/danmaku.iss`）で `plugin/release/danmaku-<版>-windows-x64-setup.exe` を作る。通常のOBSは `C:\ProgramData\obs-studio\plugins\danmaku`、ポータブル版OBSは `<OBSのフォルダ>\plugins\danmaku` に入れる。
- リリースは、`plugin/buildspec.json` の version と同じ版の印（例 `v0.1.0`）を付けてプッシュする。GitHub Actions（`.github/workflows/release.yml`、windows-2022）が組み立て、インストーラーをリリースの下書きに置く。手動実行は組み立てだけ。
- 作業ツリーのパスに日本語があると、cmake の設定段階が異常終了する（2026-12-01）。英字だけのジャンクション（例 `%TEMP%\danmaku-wt`）を作り、そこから組み立てる。
- `plugin/.deps`（OBSのソースと依存物）は、最初の `cmake --preset` で自動で取得される。手元にある既存の `.deps` へのジャンクションにしてもよい。その場合、消すときは `rmdir` でリンクだけ消し、中身ごと消す命令を使わない。
- ライセンスは GPL-2.0-or-later（OBSのプラグインのため）。同梱の qrcode-generator はMIT。
