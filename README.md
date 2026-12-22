# PDF かんたん編集

ブラウザだけで動く PDF 編集アプリです。iPad（Safari）と Windows（Edge / Chrome）で使えます。
PDF はすべて端末の中で処理され、外部のサーバーには送信されません。

**アプリの URL:** https://oznet-kenzo.github.io/PDF-editor/

## できること

- ページの切り出し（選んだページだけを保存）
- ページの並べ替え（ドラッグ、または「前へ」「後ろへ」）
- ページの回転・複製・削除、白紙ページの追加
- 別の PDF の差し込み・結合
- 手書き（Apple Pencil・マウス・指）、半透明マーカー（まっすぐ引く設定あり）、消しゴム
- 図形：直線・矢印・四角・丸（「選択」で移動・大きさ変更）
- 書き込み画面のままページ送り（複数ページを選んで開くと、選んだページだけを順に表示）
- キーボードでの文字入力（日本語対応。フォントは BIZ UDゴシック）
- スタンプ：自動火災報知設備の図示記号、点検用（済・不良・要確認など）、図面の凡例を切り抜いて自分で登録、文字スタンプ作成
- 元に戻す・やり直し

## ホーム画面に追加（アプリのように使う）

- **iPad:** Safari で URL を開く → 共有ボタン（□↑）→「ホーム画面に追加」
- **Windows:** Edge で URL を開く → アドレスバー右の「アプリを利用できます」アイコン →「インストール」

## 開発

```
npm install
npm run dev     # 開発サーバー
npm run build   # dist/ に出力
```

`main` ブランチに push すると GitHub Actions で GitHub Pages に自動公開されます。

使用ライブラリ: pdf.js（表示）、pdf-lib + fontkit（書き出し）、HarfBuzz（フォントの間引き）、SortableJS（並べ替え）。
フォント: BIZ UDGothic（SIL Open Font License、`public/fonts/OFL.txt`）。
