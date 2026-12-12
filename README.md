# Danmaku by futao

Twitch・YouTubeのチャットを配信画面の右から左へ流す、Windows版OBS向けのプラグインです。

このリポジトリではソースコードを公開しています。製品の配布には、インストーラーと使い方マニュアルを含めます。

## セキュリティ

通信先、求める権限、保存するデータ、配布物の確かめ方は [SECURITY.md](SECURITY.md) にまとめています。

## YouTube（0.2.0・テスト中）

ソースのプロパティの「配信サービス」でYouTubeを選び、プレビューのQRコードか `https://www.google.com/device` からログインします。求める権限はYouTubeの読み取りだけです。現在は登録済みのテストユーザーだけが利用でき、7日後に再ログインが必要です。

ログインしたチャンネルの配信中の枠を探します。枠を指定する場合は「YouTubeの配信URL」を入れます。チャット受信には公式APIの `liveChatMessages.streamList` を使います。スーパーチャットは金額を先頭に付け、メンバー加入は「○○さんがメンバーになりました」と流します。TwitchとYouTubeを表示する場合はソースを分けます。Twitchのログインあり・なしの両方の接続方法は引き続き使えます。

利用量の上限は全利用者で共有します。上限に達すると接続を止め、画面に通知します。APIによる通常の切断後は、続きの位置から再接続します。

ソースから組み立てる場合、YouTube用のシークレットを公開ソースへ入れないでください。配布用の組み立てでは、リポジトリのActions secret `YOUTUBE_CLIENT_SECRET` を `Package.ps1` の実行時だけ渡します。設定なしのローカルビルドでもTwitchは使えますが、YouTubeはログインできません。

## ライセンス

GPL-2.0-or-later（[LICENSE](LICENSE)）。

同梱の `overlay/js/vendor/qrcode.js` は qrcode-generator 1.4.4（Kazuhiko Arase、MITライセンス）です。
