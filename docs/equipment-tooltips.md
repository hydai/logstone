# 裝備提示框調查（2026-12-23）

以下是英、日文 Lodestone 的實測結果，不是已上線的 Logstone API。

## 資料來源

角色頁的裝備格 `.ic_reflection_box` 帶有 `data-lazy_load_url`。抽查主手（0）和身體（3）：兩個語言站都可直接 GET `/lodestone/character/{id}/equipment/tooltip/{slot}` 取得 HTML 片段，不需要執行 JavaScript。提示框根節點是 `.db-tooltip.item_detail_box`，不是一般頁面的 `.ldst__window`。

| 欄位 | 提示框選擇器 | 注意事項 |
|---|---|---|
| 實際裝備名稱 | `.db-tooltip__item__name` | 額外的稀有度 class 可能以 tab 分隔 |
| 幻化名稱 | `.db-tooltip__item__mirage` | 與實際名稱不同，缺少時不應視為解析失敗 |
| 物品等級 | `.db-tooltip__item__level` | 身體裝備樣本分別顯示 `Item Level 780` 和 `ITEM LEVEL 780` |
| 角色需求等級 | `.db-tooltip__item_equipment__level` | 同一件裝備顯示 `Lv. 100` 和 `Lv 100～`，不能拿來算物品等級 |
| 實際裝備圖示 | `.db-tooltip__item__icon__item_image` 的 `src` | 可能不同於角色頁顯示的圖示，不能只用角色頁圖示作快取鍵 |

## 建議與待確認事項

- 保留既有 `/character/{id}` 的單次查詢。實測一個角色有 12 個提示框，全部讀取會讓一次冷查詢從 1 次變成 13 次上游請求。先考慮讓前端按需查單一裝備格，而非每次讀取整套。
- 從 `src/parsers/character-parser.ts` 的 `GEAR_SLOTS` 共用格位對照，只在選定的語言站建構已知路徑。若另設快取，鍵至少要區分語言、角色和格位，並評估換裝造成的時間差。
- 先確認空格、靈魂水晶、面部配飾、HQ 標記和無幻化的行為。單件物品等級不等於整套平均物品等級。
- 測試用手寫的匿名片段，覆蓋兩種語言、等級欄位區分、缺少幻化與錯誤頁。不要把真實角色頁或帶角色 ID 的 URL 存入 fixtures。
