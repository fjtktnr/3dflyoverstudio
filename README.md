# GPX 3D Flyover Studio

ランニングのGPXから、地名・走行距離・スタート／ゴール演出を含む縦長動画を作る静的Webアプリです。HTML・CSS・JavaScriptとMapLibre GL JSを使用しています。ビルドやアプリ用サーバーは不要です。

## 使い方

1. ページを開きます。皇居周辺を模した約4.90 kmのサンプルが自動で読み込まれます。
2. 「GPXファイルを選択」で手元のファイルを開きます。PCではドラッグ＆ドロップも使えます。
3. 地図の種類、3D建物、地名表示、カメラ追従を設定し、再生ボタンと速度メニューでプレビューします。
4. 「動画を書き出す」を押します。先頭から実時間で録画します。録画中はタブを手前に表示し、スマートフォンでは画面ロックを避けてください。
5. 「動画を保存」を押します。端末によってはブラウザのダウンロード一覧やファイルアプリに保存されます。

決まった長さの動画にしやすいよう、1倍速の再生時間は距離に応じて20〜55秒に設定しています。GPXの計測時刻を使った等速再現ではありません。複数のトラック区間を読み込み、区間間の空白は走行距離へ加算しません。トラックがない場合はGPXのルートを使用します。読み込み上限は16 MBです。現在地の地名は画面上部に表示され、ルートに沿って切り替わります。通常地図と航空写真の両方で、拡大すると地図データに収録されている町名・丁目・駅・公園なども地図上に表示されます。これらの地名は書き出し動画にも入ります。湘南〜早川の代表地点とGPX内の名前付きウェイポイントは地図上にも表示します。そのほかは地図タイルの近隣地名を使い、候補が取得できない場所では緯度・経度を表示します。ゴールに到達すると、ルート名と総距離を添えた「FINISH!」が表示され、書き出した動画では約3秒間表示されます。建物の表示と高さは地図データの収録状況に依存します。

## GitHub Pagesへの公開

1. GitHubでリポジトリを作成します。GitHub Freeで公開する場合は公開リポジトリを選択します。
2. 配布ZIPを展開し、展開したファイルを **リポジトリのルート** に置いて main ブランチへコミットします。index.html、style.css、studio.js、route.mjs、kokyo.gpx、README.md、.nojekyll を同じ階層に置きます。ZIP自体は配置不要です。
3. リポジトリの **Settings → Pages** を開きます。**Build and deployment → Source** で **Deploy from a branch** を選び、**main** と **/(root)** を指定して **Save** を押します。
4. 公開処理が終わったら **Settings → Pages** の公開URLを開き、サンプルルートを再生します。

[GitHub Pagesの公開元を設定する公式手順](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

ローカルでの試用には、展開先を静的HTTPサーバーで配信します。たとえば Python 3 がある場合は、展開先で次を実行して http://localhost:8000/ を開きます。

    python -m http.server 8000 --bind 127.0.0.1

## 地図データ・通信・APIキー

| 機能 | データと利用条件 |
| --- | --- |
| 通常地図・3D建物・地名 | OpenFreeMapの公開ベクトルタイルとOpenStreetMap由来のデータ。APIキー不要。アプリと動画に出典を表示します。 |
| 航空写真 | 国土地理院「全国最新写真（シームレス）」。APIキー不要。日本国内の提供範囲で表示されます。写真タイルの取得範囲外や取得できない箇所には通常地図が残ります。 |

OpenStreetMapの著作権表示は画面内に残してください。動画の概要欄にも著作権ページへのリンクを記載できます。航空写真を公開するときは、地理院タイル一覧の備考、収録地域ごとの撮影元・第三者の権利、利用目的に応じた条件を確認してください。動画には地理院タイルを加工して利用した旨と、該当しうる衛星画像のクレジットを焼き込みます。概要欄にも地理院タイル一覧へのリンクを記載してください。

- [OpenFreeMapの案内](https://openfreemap.org/)
- [OpenStreetMapの著作権とライセンス](https://www.openstreetmap.org/copyright)
- [映像でのOSM出典表示指針](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines#TV,_film,_or_video_productions)
- [地理院タイル一覧](https://maps.gsi.go.jp/development/ichiran.html)
- [国土地理院コンテンツ利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html)

GPXファイルと録画データはブラウザ内で処理し、アップロードしません。地名検索用の外部APIも使用しません。MapLibreのライブラリ、地図・写真・文字などの取得には通信が発生し、表示範囲に対応するタイル番号が各地図配信元に送られます。

## 録画と端末の対応

録画は縦長9:16、720 × 1280、目標30 fps、音声なしです。ブラウザが対応するMP4またはWebMを選びます。WebGLと地図を利用できれば、録画非対応の環境でもプレビューを使えます。スマートフォンでも画面幅に合わせて操作パネルを配置します。動画形式や録画の可否、実際のフレームレートはブラウザと端末性能に依存します。地図が出ない場合は通信環境とWebGLの利用可否を確認してください。

[MediaRecorderの対応形式判定](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static)


