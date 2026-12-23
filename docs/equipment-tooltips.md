# 裝備提示框調查（2026-12-23）

以下是英、日文 Lodestone 的實測紀錄。單件與整套裝備 API 已實作，使用方式見 [README](../README.md)。

## 資料來源

角色頁的裝備格 `.ic_reflection_box` 帶有 `data-lazy_load_url`。抽查主手（0）和身體（3）：兩個語言站都可直接 GET `/lodestone/character/{id}/equipment/tooltip/{slot}` 取得 HTML 片段，不需要執行 JavaScript。提示框根節點是 `.db-tooltip.item_detail_box`，不是一般頁面的 `.ldst__window`。

| 欄位 | 提示框選擇器 | 注意事項 |
|---|---|---|
| 實際裝備名稱 | `.db-tooltip__item__name` | 額外的稀有度 class 可能以 tab 分隔 |
| 幻化名稱 | `.db-tooltip__item__mirage` | 與實際名稱不同，缺少時不應視為解析失敗 |
| 物品等級 | `.db-tooltip__item__level` | 身體裝備樣本分別顯示 `Item Level 780` 和 `ITEM LEVEL 780` |
| 角色需求等級 | `.db-tooltip__item_equipment__level` | 同一件裝備顯示 `Lv. 100` 和 `Lv 100～`，不能拿來算物品等級 |
| 實際裝備圖示 | `.db-tooltip__item__icon__item_image` 的 `src` | 可能不同於角色頁顯示的圖示，不能只用角色頁圖示作快取鍵 |

## 平均裝等估算（Phase 3.3）

[官方指南](https://na.finalfantasyxiv.com/uiguide/equipment/equipment-il/il_average.html) 說明用途，但沒有給完整公式。`EstimatedAverageItemLevel` 是 Logstone 根據裝備清單推算的整數，不是遊戲回報值，不宜拿來判定副本資格。

- 參考 [XIVGear 的 avgIlvl](https://github.com/xiv-gear-planner/gear-planner/blob/bbb59d0cc459382577bb807c4930a5ddb0778f99/packages/core/src/gear.ts#L1435)：一般為 10 格防具與飾品加 2 格武器，空格補 0，雙手武器算兩次。青魔排除兩格武器。Logstone 最後向下取整。
- 職業由角色頁 `ActiveClassJob.Key` 決定。騎士、劍術師及有獨立副工具的製作職、採礦工與園藝工分別計主副手；副手空著不重複計主手。雙手職業若同時讀到副手則回 `null`。
- 黑白魔及其基礎職：XIVAPI 資料版本 `a6763f1ad063eb10` 的 ItemUICategory 6、8 均有需求等級 50 的單手武器，但沒有 51 以上的。據此僅在武器需求等級高於 50 時推定雙手；低等或需求等級不明時，有副手則分開計，無副手回 `null`。不以角色等級代替武器需求等級。
- 未辨識或未確認規則的職業（含漁夫與獸使）回 `null`。多格舊裝、各格快取時間不同或職業變更可能使估算失準。此值在組合整套回應時產生，不寫入 KV，不改單件或角色回應。

## 初期調查筆記

- 保留既有 `/character/{id}` 的單次查詢。實測一個角色有 12 個提示框，全部讀取會讓一次冷查詢從 1 次變成 13 次上游請求。先考慮讓前端按需查單一裝備格，而非每次讀取整套。
- 從 `src/parsers/character-parser.ts` 的 `GEAR_SLOTS` 共用格位對照，只在選定的語言站建構已知路徑。若另設快取，鍵至少要區分語言、角色和格位，並評估換裝造成的時間差。
- 先確認空格、靈魂水晶、面部配飾、HQ 標記和無幻化的行為。單件物品等級不等於整套平均物品等級。
- 測試用手寫的匿名片段，覆蓋兩種語言、等級欄位區分、缺少幻化與錯誤頁。不要把真實角色頁或帶角色 ID 的 URL 存入 fixtures。
