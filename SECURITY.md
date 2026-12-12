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
| `oauth2.googleapis.com` | Googleのログインコードの要求、認可の確認、ログイン情報の更新 | 画面 |
| `youtube.googleapis.com` | YouTubeの配信枠の検索、配信URLの確認、公式APIによるチャット受信 | 画面 |
| `api.betterttv.net`、`api.frankerfacez.com`、`7tv.io` | BTTV・FFZ・7TVのスタンプの一覧 | 画面 |
| 画像の配信元（`static-cdn.jtvnw.net`、`cdn.betterttv.net`、`d3aqoihi2n8ty8.cloudfront.net` と、FFZ・7TVの一覧が示す画像URL） | スタンプとCheermoteの画像 | 画面 |

`d3aqoihi2n8ty8.cloudfront.net` は、TwitchがCheermoteの画像を置いている配信元です。

プラグイン（DLL）自身が行う通信は、`id.twitch.tv` へのログインコードの要求だけです（`plugin/src/plugin-main.c` の `request_device_code`）。DLLが既定のブラウザで開くのは、選択したサービスに応じて `https://www.twitch.tv/activate` または `https://www.google.com/device` です。

## YouTubeの権限と保存するデータ

- Googleのデバイスコード方式でログインし、権限は `https://www.googleapis.com/auth/youtube.readonly` だけを求めます。コメント投稿・削除や配信設定の変更は行いません。YouTubeはログインが必須です。
- YouTubeのログイン情報は、OBSのlocalStorageの `danmaku.v1.youtube.auth` に保存します。Twitchのログイン情報とは別です。下記のローカルHTML同士で保存領域を共有する注意はYouTubeにも当てはまります。
- 「YouTubeからログアウト」はPC内のログイン情報を消します。Google側の許可を取り消す場合は、[Googleアカウントの接続管理](https://myaccount.google.com/connections)でDanmakuの接続を削除してください。
- 現在はGoogle側の設定が「テスト中」で、登録済みのテストユーザーだけがログインできます。認可は7日で失効します（[Googleの説明](https://support.google.com/cloud/answer/15549945?hl=en)）。
- クライアントIDは公開します。クライアントシークレットは公開ソースに置かず、GitHub Actionsのsecretからパッケージ作成時にだけ入れます。ただし、配布ファイルから取り出せるため、シークレットを秘匿できる仕組みではありません。各利用者のログイン情報は配布ファイルに含めません。
- 利用量の上限はDanmakuのプロジェクトで全利用者が共有します。コメントの内容は保存しません。表示中のコメントと重複防止用の直近のIDはメモリ内にだけ保持します。

## Twitchの権限と保存するデータ

- Twitchに求める権限は `user:read:chat`（チャットを読む）だけです。投稿、配信設定の変更、ささやき（Whisper）の閲覧はできません。
- 公開クライアントとして登録しているため、ソースコードにクライアントシークレットはありません。
- ログイン情報（アクセストークンとリフレッシュトークン）は、OBSのブラウザ機能の保存領域（localStorage、キー名 `danmaku.v1.twitch.auth`）に保存されます。この保存領域は、OBSのユーザー設定フォルダーの中にあります。
- 配信者の設定（表示の大きさなど）はOBSのシーンの設定に保存されます。チャットの内容は保存しません。

### 保存場所についての注意

OBSのブラウザソースで開くローカルのHTMLファイルは、すべて同じオリジン（`http://absolute`）を共有します。そのため、利用者が別のローカルHTMLファイルをOBSに読み込ませると、そのHTMLからこのログイン情報を読めます。

保存場所を変えていないのは、次の理由からです。

- Twitchの権限はチャットの読み取りだけです。YouTubeの権限は `youtube.readonly` で、チャット以外のアカウント情報も読み取れる範囲を含むため、YouTubeのログイン情報も他人に渡さないでください。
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
- Twitchのログインコードを要求し、選択したサービスのログインページを開く

ソースコードは `plugin/src/plugin-main.c` の1ファイルです。

## 配布物の確かめ方

インストーラーは、GitHub Actions（`.github/workflows/release.yml`）が、このリポジトリのソースコードから作ります。

0.2.0以降のYouTube対応ビルドでは、`youtube-config.js` にActions secretを組み込みます。この1ファイルは公開ソースの空の設定とは異なります。公開するハッシュとビルド証明は、組み込み後の配布ファイルを対象にします。

1. **SHA-256を照合する**：配布物と一緒に、インストーラーのSHA-256をお知らせしています。GitHub Actionsの実行結果の概要（Summary）にも記録されます。PowerShellで次のように調べて比べます。

   ```powershell
   Get-FileHash .\danmaku-0.1.2-windows-x64-setup.exe -Algorithm SHA256
   ```

2. **ビルド元の証明を確かめる**（0.1.1以降）：インストーラーには、GitHubのビルド証明（artifact attestation）が付いています。そのファイルがこのリポジトリのどのコミットから、どのワークフローで作られたかを確かめられます。

   - ブラウザだけで確かめる：[このリポジトリのビルド証明の一覧](https://github.com/YuiFutao/Danmaku/attestations)から、SHA-256が一致するものを開きます。0.1.2のインストーラーは[こちら](https://github.com/YuiFutao/Danmaku/attestations/79778069)（タグ `v0.1.2`、コミット `315a1a8`）、0.1.1のインストーラーは[こちら](https://github.com/YuiFutao/Danmaku/attestations/79649743)（タグ `v0.1.1`、コミット `08eb1ec`）です。
   - [GitHub CLI](https://cli.github.com/) で確かめる：

     ```powershell
     gh attestation verify .\danmaku-0.1.2-windows-x64-setup.exe --repo YuiFutao/Danmaku
     ```

3. **インストールされたファイルを確かめる**：インストール先（通常は `C:\ProgramData\obs-studio\plugins\danmaku`）のファイルのSHA-256を、下の表と比べます。0.1.2からは、インストールされる各ファイル（`danmaku.dll` を含む）にもビルド証明を付けているので、`gh attestation verify` でインストール済みのファイルを直接確かめることもできます。

4. **ウイルス対策ソフトで調べる**：Microsoft Defenderなど、お使いのウイルス対策ソフトで調べられます。VirusTotalの結果：[0.1.2](https://www.virustotal.com/gui/file/f8664f705e0d8305d7cd6434aef5f5aabac0aa1e06ce3177c87c3a502d35a7ee)、[0.1.1](https://www.virustotal.com/gui/file/efa05cd8bed7fb4766750ba89b0ee0ccb413e6fe623cc0d1dae8f4608a450a3f)。0.1.2は、69社中4社（Arctic Wolf、DeepInstinct、SecureAge、Skyhigh）が機械学習や推測による判定で検出し、Microsoftを含むほかの65社は検出なしでした（2026-12-11）。アプリのコードは、0.1.1と同じです。Inno Setupで作ったインストーラーは中身が圧縮されているため、この種の判定にかかることがあります。

インストーラーには、まだコード署名をしていません。そのため、Windowsの SmartScreen が警告を出すことがあります。

### 0.1.2 のファイルのSHA-256

インストーラーと同じビルド（[実行記録](https://github.com/YuiFutao/Danmaku/actions/runs/48771253428)）で作られたファイルです。テキストのファイルは、タグ `v0.1.2` のソースと同じSHA-256です。

| ファイル | SHA-256 |
|---|---|
| `danmaku-0.1.2-windows-x64-setup.exe` | `f8664f705e0d8305d7cd6434aef5f5aabac0aa1e06ce3177c87c3a502d35a7ee` |
| `danmaku.dll` | `daca2af22cbeff72b1d2a2aff1c4b859e3d5c75f8aab92475b2a8dc6d7c0dd42` |
| `data/locale/en-US.ini` | `bded926f7d6bcdb73f05e5633e80d95535abb95308f9c4b1b8d9102d6c21f5f0` |
| `data/locale/ja-JP.ini` | `e018ae4eba43e3a3ea8dd5d8b0ccb67e4ec4c07f610f0073122086be50329d12` |
| `data/overlay/index.html` | `e8146aa0ab3999a8d64590d0ef396dd1f22d2a251638f1602ddf85633d256b14` |
| `data/overlay/js/emotes.js` | `69af2d948d830acca7000101b75a7dcbfdcf74fe4ea680a8112f007eaf3171d3` |
| `data/overlay/js/irc.js` | `e302cb2acda1db628e22e10a97d0f8c6b11272b876f4731c32cc122bdf5d81c7` |
| `data/overlay/js/lanes.js` | `f7d302d0959f9588c919b0347c992e10fb8c592a69f35653be94b006a0e84359` |
| `data/overlay/js/main.js` | `48641e7a872839477fbe1c6f6460756dd4d73892cde778ef0bc4cd1cbdb02c97` |
| `data/overlay/js/message.js` | `195cda4b09cfb5887853602c71cb31c930c31818ccda3afa0132a35790f9f4aa` |
| `data/overlay/js/settings.js` | `dcf5f86e05d130708ca90f47b51bab57777a918011f6707c9ca59a2934a96c42` |
| `data/overlay/js/twitch.js` | `b81bf83ae86b4116a68af309e6445e621c31845819a4cbd420763986ac3b6dfd` |
| `data/overlay/js/vendor/qrcode.js` | `18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780` |
| `data/overlay/style.css` | `62c3e95d08cffa491696cb4c0717d3ce12eacfe2dc784853cb2d12ca0d6e83a7` |

### 0.1.1 のファイルのSHA-256

インストーラーと同じビルド（[実行記録](https://github.com/YuiFutao/Danmaku/actions/runs/48712976468)）で作られたファイルです。0.1.1では、テキストのファイル（`data` の中と `LICENSE`）の改行がCRLFに変換されています。そのため、このリポジトリのファイルとSHA-256は一致しませんが、改行以外の内容は同じです。0.1.2からは改行を変換せず、リポジトリのファイルと同じSHA-256になります。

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
