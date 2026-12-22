# tenkyu Monitor 0.14

Rest Lab 0.11 から同じ ID（orbitlab）で更新できます。tenkyu 0.133 は単独でも動作します。
過去の CSV は更新前に Backup で保存してください。

時計の Monitor → Background でモードを選び、Apply & exit で保存して時計に戻ります。
初期値は Off。旧 tenkyu の内部ログと重複しないよう、先に時計を 0.133 へ更新してください。

| モード | 監視内容 |
|---|---|
| Off | 常駐監視停止。Rest Lab は手動で起動可能 |
| Eco | 5分ごとの残量・推定電圧・空き RAM、30分ごとの空きストレージ、点灯・ロックイベント |
| Power | Eco に加え、GPS・コンパス・心拍・気圧の電源状態を30秒間隔で観測 |
| Performance | Power に加え、tenkyu の描画・加速度・保存処理を計測 |
| Full | Performance に加え、安静判定と加速度の欠測を記録 |

orbitmon-YYYYMMDD.v2.csv は UTC 日付です。原則5分ごとに集計し、3行ごと・日付変更・アプリ終了時に書き込みます。
電源断では未保存行が消えることがあります。直近7ファイルを保持します。Full の orbit-debug は直近3ファイルです。
Rest Lab の生データ収集は全モードで手動開始です。Delete log は Off 適用後に対象を確認して削除します。

battery_mv_est は Bangle.js 2 の公称校正による推定値です。case_c と temp_ms は時計側の最新温度と測定時刻です。
ram_free_jsvars の単位は JsVar、flash_free_bytes はバイトです。各 on_n は polls 回中の ON 観測数です。
空欄は未計測です。sample_ms は通常の加速度処理を約128回に1回抽出した合計で、sample_n はその標本数です。
Performance / Full で Draw timing の段階別計測を予約できます。

時計の設定と同じ判定条件なら、Rest Lab は動作中の tenkyu の判定器を共有します。記録開始前の同じ5分枠も含み得ます。
別の試験設定や時計未起動時は独立した判定器を使います。HRM continuous の初期値はオフです。
[グラフと再解析](graph.html) は手元の CSV だけで処理します。

## Rest Lab の使い方

1. Rest Labを開き、HRM continuous、Minutesを選び、Start recordingで開始します。
2. Stop、時間満了、アプリ終了、空き容量128 KiB未満で停止します。
3. App LoaderのBackup ZIPから同じ計測回のraw/out CSVを取り出し、[グラフページ](https://onisy.github.io/BangleApps/apps/orbitlab/graph.html)で選択します。ファイルはブラウザ内で処理します。

- raw CSVには、各加速度イベント、心拍イベント、充電状態、共通設定、気圧センサーの温度（`temperature_c`）を書き込みます。心拍測定の完了行には開始時刻を記録します。光学センサーが非接触を10秒以上離れて観測し、終了時まで続いた場合は `probe_off`、それ以外は `probe` です。`hr_error` は電源エラーの有無、`check` は時計の判定時刻と理由を記録します。
- out CSVには5分ごとの安静度0〜2、非装着、充電の判定、理由、直近の温度、変化率、温度の観測時刻を保存します。最後の未完了枠は `partial_unconfirmed` です。
- cmp CSVには約10秒ごとの状態、3軸の揺れと姿勢のRMS、心拍信頼度の集計、温度、符号付き変化率（℃/分）、基準傾向からのずれ（℃）、判定理由を保存します。

グラフは同じ時間軸に加速度・心拍信頼度・安静度・装着状態・温度・変化率を表示します。揺れ、姿勢、温度の閾値を変えると、生データから装着状態を再計算します。上段の5分結果は時計が記録したものです。温度を記録していない旧版のCSVも旧版用の判定器で読み込めます。

HRM continuousをオフにすると、時計と同じ間欠測定を行います。オンにすると記録中はRest Labの心拍電源要求を維持します。記録終了時にはRest Labが確保した電源要求を解放します。tenkyuと同時に温度を要求した場合は進行中の測定を共有します。独立動作時の装着履歴は計測回ごとに開始します。

**Save test profile** は `orbit.restcfg.json` を作成します。既存ファイルがある場合はその設定を使います。温度変化量の下限は `restTempDeltaC`（初期0.20℃）です。tenkyuでは **Rest graph → Import test profile** から同じ設定を取り込めます。[判定条件の詳細](../orbit/REST.md)

## 診断データの取り出し

アップローダーで tenkyu Monitor のデータ画面を開き、一覧取得を許可します。必要なファイルにチェックを入れ、今回の読み出しを許可します。1件はCSV、複数はJSONで端末に保存します。中止すると受信中のファイルを破棄します。外部への自動送信機能はありません。

Performance と Full では、bin_id（UTCの5分枠番号）、result_code、rest_level、result_reason、run_ms（最長継続時間）、scaled_sum_g、観測時間、心拍判定窓の情報を追加します。充電中や温度が古い場合は temp_valid が0です。save_n は成功回数、save_fail は再試行しても失敗した回数です。hr_motion_stop、hr_condition_stop、hr_charge_stop、hr_complete はそれぞれ動作状態の変化、確認不要、充電イベント、測定完了の件数です。エラーや終了時の中断は含みません。
