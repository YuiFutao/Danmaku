# セキュリティについて

Danmaku by futao が何をするか、何をしないか、配布物をどう確かめられるかをまとめます。

## 通信先

Danmaku が通信するのは次の先だけです。作者のサーバーや解析サービスへは何も送りません。

| 通信先 | 何のためか | どこから |
|---|---|---|
| `id.twitch.tv` | Twitchへのログイン（デバイスコード方式）、ログイン情報の更新と確認 | 画面（JavaScript）、プラグイン（DLL） |
| `api.twitch.tv` | Cheermoteの一覧の取得、コメント受信の登録（EventSub） | 画面 |
| `eventsub.wss.twitch.tv` | ログイン時のコメント受信 | 画面 |
| `irc-ws.chat.twitch.tv` | ログインしない時のコメント受信（匿名の閲覧専用接続） | 画面 |
| `api.betterttv.net`、`api.frankerfacez.com`、`7tv.io` | BTTV・FFZ・7TVのスタンプの一覧 | 画面 |
| 画像の配信元（`static-cdn.jtvnw.net`、`cdn.betterttv.net`、`d3aqoihi2n8ty8.cloudfront.net` と、FFZ・7TVの一覧が示す画像URL） | スタンプとCheermoteの画像 | 画面 |

`d3aqoihi2n8ty8.cloudfront.net` は、TwitchがCheermoteの画像を置いている配信元です。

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

2. **ビルド元の証明を確かめる**（0.1.1以降）：インストーラーには、GitHubのビルド証明（artifact attestation）が付いています。[GitHub CLI](https://cli.github.com/) で次のように確かめると、そのファイルがこのリポジトリのどのコミットから、どのワークフローで作られたかが表示されます。

   ```powershell
   gh attestation verify .\danmaku-0.1.1-windows-x64-setup.exe --repo YuiFutao/Danmaku
   ```

3. **ウイルス対策ソフトで調べる**：Microsoft Defenderなど、お使いのウイルス対策ソフトで調べられます。

インストーラーには、まだコード署名をしていません。そのため、Windowsの SmartScreen が警告を出すことがあります。

## ビルドの安全対策

- OBSのソースと依存物は、`plugin/buildspec.json` に書いたSHA-256と照合してから使います。
- GitHub Actionsで使う外部のアクションは、コミットSHAで固定しています。Inno Setupはバージョンを固定しています。
- GitHub CodeQL（`.github/workflows/codeql.yml`）で、C、JavaScript、ワークフローの定義を自動で検査しています。

## 脆弱性の報告

脆弱性を見つけた場合は、公開のIssueではなく、このリポジトリの Security タブの「Report a vulnerability」から非公開で報告してください。
