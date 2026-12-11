# セキュリティについて

Danmaku by futao が何をするか、何をしないか、配布物をどう確かめられるかをまとめます。

## 通信先

Danmaku が通信するのは次の先だけです。作者のサーバーや解析サービスへは何も送りません。

| 通信先 | 何のためか | どこから |
|---|---|---|
| `id.twitch.tv` | Twitchへのログイン（デバイスコード方式）、ログイン情報の更新と確認 | 画面（JavaScript）、プラグイン（DLL） |
| `api.twitch.tv` | Cheermoteの一覧の取得、コメント受信の登録（EventSub） | 画面 |
| `eventsub.wss.twitch.tv` | コメント受信 | 画面 |
| `api.betterttv.net`、`api.frankerfacez.com`、`7tv.io` | BTTV・FFZ・7TVのスタンプの一覧 | 画面 |
| 画像の配信元（`static-cdn.jtvnw.net`、`cdn.betterttv.net`、`d3aqoihi2n8ty8.cloudfront.net` と、FFZ・7TVの一覧が示す画像URL） | スタンプとCheermoteの画像 | 画面 |

`d3aqoihi2n8ty8.cloudfront.net` は、TwitchがCheermoteの画像を置いている配信元です。

0.1.1までは、ログインせずに使う設定のときに `irc-ws.chat.twitch.tv`（匿名の閲覧専用接続）も使っていました。0.1.2でこの設定を廃止し、コメントはTwitchにログインして受け取るだけになりました。

プラグイン（DLL）自身が行う通信は、`id.twitch.tv` へのログインコードの要求だけです（`plugin/src/plugin-main.c` の `request_device_code`）。DLLが既定のブラウザで開くのは `https://www.twitch.tv/activate` だけで、他のURLは開きません。

## Twitchの権限と保存するデータ

- Twitchに求める権限は `user:read:chat`（チャットを読む）だけです。投稿、配信設定の変更、ささやき（Whisper）の閲覧はできません。
- 公開クライアントとして登録しているため、ソースコードにクライアントシークレットはありません。
- ログイン情報（アクセストークンとリフレッシュトークン）は、OBSのブラウザ機能の保存領域（localStorage、キー名 `danmaku.v1.twitch.auth`）に保存されます。この保存領域は、OBSのユーザー設定フォルダーの中にあります。
- 配信者の設定（表示の大きさなど）はOBSのシーンの設定に保存されます。チャットの内容は保存しません。

### 保存場所についての注意

OBSのブラウザソースで開くローカルのHTMLファイルは、すべて同じオリジン（`http://absolute`）を共有します。そのため、利用者が別のローカルHTMLファイルをOBSに読み込ませると、そのHTMLからこのログイン情報を読めます。

保存場所を変えていないのは、次の理由からです。

- 漏れても、権限は「チャットを読む」だけです。
- この方法で盗むには、利用者のPCにHTMLファイルを置き、OBSに読み込ませる必要があります。PCにファイルを置ける攻撃者なら、OBSのプラグイン（DLL）自体を差し替えられます。
- 同じページを手動でブラウザソースとして追加した場合も、同じログインを使えます。

信頼できないHTMLファイルをOBSのブラウザソースに読み込ませないでください。

### ログイン情報を消すには

- Danmakuのソースのプロパティにある「Twitchからログアウト」のボタンで、保存したログイン情報を消せます。
- Twitch側で許可を取り消すには、Twitchの「設定」→「リンク」（https://www.twitch.tv/settings/connections）で「Danmaku by futao」の連携を解除します。

## インストーラー

- Inno Setupで作っています。定義は `plugin/installer/danmaku.iss` です。
- 外部からのダウンロードや、他のプログラムの実行はしません。
- 入れる先は、通常のOBSなら `C:\ProgramData\obs-studio\plugins\danmaku`、ポータブル版のOBSならそのOBSのフォルダーの中の `plugins\danmaku` です。
- 0.1.1から、管理者権限なしでインストールできます。最初に「自分だけ／すべてのユーザー」を選ぶ画面が出ます。どちらを選んでも動きます。
- 0.1.0は管理者権限でインストールする方式でした。0.1.0の上に更新するときは、前回と同じ管理者権限で動きます。0.1.0のファイルは一般ユーザーの権限では上書きできないためです。
- インストールとアンインストールの前に、OBSが起動していないかを確かめます。
- アンインストールでは、入れたファイルを消します。

## プラグイン（DLL）

OBSのプラグインは、どれもOBSと同じプロセスの中で動きます。Danmakuも同じです。DLLの役割は次の3つだけです。

- OBSのソースの設定画面を作る
- 画面（HTML）を読み込んだブラウザソースを作る
- Twitchのログインコードを要求し、ログインのページを開く

ソースコードは `plugin/src/plugin-main.c` の1ファイルです。

## 配布物の確かめ方

インストーラーは、GitHub Actions（`.github/workflows/release.yml`）が、このリポジトリのソースコードから作ります。

1. **SHA-256を照合する**：配布物と一緒に、インストーラーのSHA-256をお知らせしています。GitHub Actionsの実行結果の概要（Summary）にも記録されます。PowerShellで次のように調べて比べます。

   ```powershell
   Get-FileHash .\danmaku-0.1.1-windows-x64-setup.exe -Algorithm SHA256
   ```

2. **ビルド元の証明を確かめる**（0.1.1以降）：インストーラーには、GitHubのビルド証明（artifact attestation）が付いています。そのファイルがこのリポジトリのどのコミットから、どのワークフローで作られたかを確かめられます。

   - ブラウザだけで確かめる：[このリポジトリのビルド証明の一覧](https://github.com/YuiFutao/Danmaku/attestations)から、SHA-256が一致するものを開きます。0.1.1のインストーラーは[こちら](https://github.com/YuiFutao/Danmaku/attestations/79649743)です（タグ `v0.1.1`、コミット `08eb1ec`）。
   - [GitHub CLI](https://cli.github.com/) で確かめる：

     ```powershell
     gh attestation verify .\danmaku-0.1.1-windows-x64-setup.exe --repo YuiFutao/Danmaku
     ```

3. **インストールされたファイルを確かめる**：インストール先（通常は `C:\ProgramData\obs-studio\plugins\danmaku`）のファイルのSHA-256を、下の表と比べます。0.1.1より後の版では、インストールされる各ファイルにもビルド証明を付け、ファイルの一覧とSHA-256をGitHub Actionsの実行結果の概要（Summary）に記録します。

4. **ウイルス対策ソフトで調べる**：Microsoft Defenderなど、お使いのウイルス対策ソフトで調べられます。0.1.1のインストーラーは[VirusTotalの結果](https://www.virustotal.com/gui/file/efa05cd8bed7fb4766750ba89b0ee0ccb413e6fe623cc0d1dae8f4608a450a3f)も公開しています。

インストーラーには、まだコード署名をしていません。そのため、Windowsの SmartScreen が警告を出すことがあります。

### 0.1.1 のファイルのSHA-256

インストーラーと同じビルド（[実行記録](https://github.com/YuiFutao/Danmaku/actions/runs/48712976468)）で作られたファイルです。0.1.1では、テキストのファイル（`data` の中と `LICENSE`）の改行がCRLFに変換されています。そのため、このリポジトリのファイルとSHA-256は一致しませんが、改行以外の内容は同じです。0.1.1より後の版では改行を変換せず、リポジトリのファイルと同じSHA-256になります。

| ファイル | SHA-256 |
|---|---|
| `danmaku-0.1.1-windows-x64-setup.exe` | `efa05cd8bed7fb4766750ba89b0ee0ccb413e6fe623cc0d1dae8f4608a450a3f` |
| `LICENSE` | `892d0a23e7c96c84fc1445ed792cba6687413861b6d16d6a9a2e0480ebb52092` |
| `danmaku.dll` | `14a909124521f4e4e830714457de75f3d954839b847b070d944ec0893fdf2574` |
| `data/locale/en-US.ini` | `ac5a752a1360a6e9cbd9ee691f08c8a4197ec7f0ea564179c0d385de2494897e` |
| `data/locale/ja-JP.ini` | `93f6cb673de269c59e8962751ef2c4964d6a60649f71f440412c98114cdd3f07` |
| `data/overlay/index.html` | `b26e3c439107661b139e1bdb8cd8f2a630ffea509a683879cbdd563d85e82641` |
| `data/overlay/js/emotes.js` | `e80fbc78668c0fb4224788a30d15024c6313b1d804260c7e453730bdb3b37c90` |
| `data/overlay/js/irc.js` | `bc09396c0339b3e793fb900848e8ddc4391215ee3af9c35088dc8ff5015c4af2` |
| `data/overlay/js/lanes.js` | `57f0ae8343e4a1426e27c5bd801ddc0d1859160d06d85a15b0fbd346e195d2a1` |
| `data/overlay/js/main.js` | `1c8732a31e2c51ae9ff25fe763793128557e528b129e9b557c69d23a68b6dab3` |
| `data/overlay/js/message.js` | `8e2dceb9225a816ffded9153d00abf4d746808250dbf1fbda46c25961f3a620e` |
| `data/overlay/js/settings.js` | `d275fc9e241180dd9970f101ca40411442cd8334a9369fc38f735d9bf9befc39` |
| `data/overlay/js/twitch.js` | `757a3944176030422c9fdc55761969c1241ac7ec7c45058ca1f31cf7c363fd17` |
| `data/overlay/js/vendor/qrcode.js` | `4b6133cbb5a13ecdc26cfa897d0daf7bb9b08232032cdd381e82f2baf3653b5f` |
| `data/overlay/style.css` | `9df1ab622dbffe36982108316560d411d387bfd8869f4df08785873d64323f41` |

## ビルドの安全対策

- OBSのソースと依存物は、`plugin/buildspec.json` に書いたSHA-256と照合してから使います。
- GitHub Actionsで使う外部のアクションは、コミットSHAで固定しています。Inno Setupはバージョンを固定しています。
- GitHub CodeQL（`.github/workflows/codeql.yml`）で、C、JavaScript、ワークフローの定義を自動で検査しています。

## 脆弱性の報告

脆弱性を見つけた場合は、公開のIssueではなく、このリポジトリの Security タブの「Report a vulnerability」から非公開で報告してください。
