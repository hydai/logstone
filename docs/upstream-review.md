# Logstone 上游調查：CWLS、Linkshell 與 PvP Team

調查日期：2026-12-23。這是開發前的比較，不是已提供的 API。以下區分 GitHub 主線、已發布的 npm 套件、尚未合併的提案與官網抽樣。未安裝或執行第三方 parser。

## 哪裡有現成實作？

| 來源（調查時版本） | 可參考 | 不宜直接採用 |
|---|---|---|
| [xivapi/lodestone-css-selectors `a96d68b`](https://github.com/xivapi/lodestone-css-selectors/tree/a96d68babf741a2f40637e99ae24c9309b15c9ef)（Unlicense） | `meta.json` 的網址，以及 `cwls/`、`linkshell/`、`pvpteam/` 各自的資料、成員和 `search/` 搜尋定義，共 9 份 JSON | 不是 HTTP API。型別、欄位名稱及相對位置需要驗證；有些 CSS 語法不在本地解析器支援範圍內。 |
| [xivapi/nodestone `5b7eec6`](https://github.com/xivapi/nodestone/tree/5b7eec64008ba40175ac0ff24f7f44ee1093f77e/src) 及 `@xivapi/nodestone@0.2.8` | `core/` 中的定義載入、分頁和 `search/`；可以比較既有設計 | 主線 `server.ts` 只有角色、自由部隊及兩種搜尋。npm tarball 內的 CWLS JSON 不等於可呼叫的方法。套件標 MIT，倉庫未附獨立授權檔，見 [#17](https://github.com/xivapi/nodestone/issues/17)。 |
| [xivapi/NetStone `6a0c518`](https://github.com/xivapi/NetStone/tree/6a0c518aa8041df8f7821adc64e1df2da3654628)（MIT） | **首選行為參考**。[Client](https://github.com/xivapi/NetStone/blob/6a0c518aa8041df8f7821adc64e1df2da3654628/NetStone/LodestoneClient.cs#L269)、[查詢模型](https://github.com/xivapi/NetStone/blob/6a0c518aa8041df8f7821adc64e1df2da3654628/NetStone/Search/Linkshell/LinkshellSearchQuery.cs)、[整合測試](https://github.com/xivapi/NetStone/blob/6a0c518aa8041df8f7821adc64e1df2da3654628/NetStone.Test/Tests.cs#L569) 已涵蓋兩種聯絡貝搜尋、資料與成員翻頁 | C#/.NET，不是 Worker 依賴。舊測試中的 DC 名稱及真人範例不宜搬用；未見對等的獨立 PvP Team 查詢方法。 |
| [@miichom/lodestone 0.1.1](https://www.npmjs.com/package/@miichom/lodestone/v/0.1.1)（MIT） | 發布包的 `dist/index.d.ts` 和 `dist/index.js` 有 `cwls`、`linkshell`、`pvpteam`；參考桌面版欄位、成立時間、查詢參數 | CWLS `members` 是人數，不是完整名冊。仍要自己處理分頁、驗證及本地 API 格式。 |
| [Nodestone PR #21](https://github.com/xivapi/nodestone/pull/21)（`d6f751a`）、[Selectors PR #34](https://github.com/xivapi/lodestone-css-selectors/pull/34)（`425ed85`） | 尚未合併。`src/routes/`、`src/schemas/` 有三類社群的 TypeScript 路由與 Zod 模型。可參考可空欄位、參數白名單以及用 schema 產生文件的思路 | 和上列已發布套件不同。PR #21 用行動版 UA，CWLS、PvP 搜尋 ID 正則只接受數字；實測 ID 含字母。CWLS 的 `crossworld_linkshell_count` 也不同於表單 `character_count`。不建議直接依賴 PR 分支。 |

## 與本地 selector 的差異

[比較 `245db29...a96d68b`](https://github.com/xivapi/lodestone-css-selectors/compare/245db29809ca42312aa61f5241a5f38b95059476...a96d68babf741a2f40637e99ae24c9309b15c9ef)：主線多一筆合併紀錄，檔案零差異。**不需要為了新功能全面同步。** 這也不表示本地所有檔案都等於該版。逐一比較 `src/lib/lodestone-css-selectors/` 的 13 個 JSON：

- `profile/classjob.json` 相同。移除 `type`、`types` 後另有 4 份相同：`freecompany/{members,seeking}.json`、`profile/{achievements,attributes}.json`。
- 其餘 8 份有內容差異。保留 `freecompany/freecompany.json`、`profile/{character,minion,mount}.json`、`search/{character,freecompany}.json` 的在地修正；勿恢復過時的行內 `gearset.json`。
- **值得另案修正**：本地 `freecompany/focus.json` 的 `LEVELING.NAME` 取第 2 項，但 `STATUS` 和 `ICON` 取第 3 項（Casual）。`extractFocus()` 確實依 `STATUS` 決定是否加入名稱。上游三者都指向第 2 項。先補 Leveling / Casual 一開一關的反向測試，再單獨修正並依專案規則處理快取版本。
- `freecompany/reputation.json` 上游使用 `:nth-last-of-type`，本地 FC parser 不支援；不能只換檔。PvP `MATCHES` 的 `:last-of-type` 同樣需要改寫或新增測試後支援。

## 官網抽樣與相容性

以 `q=Moon` 抽查 NA、JP 桌面版三種搜尋及詳情；另比對 NA 手機版 CWLS。僅記錄結構和筆數，沒有保存真人頁面。數量隨時間變化，不應作為固定測試期望。

| 類型 | 官網路徑 | ID 樣本 | 搜尋篩選 |
|---|---|---|---|
| CWLS | `/lodestone/crossworld_linkshell/` | 40 位十六進位字串 | `dcname` 是區域，不是 World 或 Gaia 等 DC |
| Linkshell | `/lodestone/linkshell/` | 17 位十進位字串 | `worldname`；可沿用現有 world 參數處理方式，再驗證 DC 篩選 |
| PvP Team | `/lodestone/pvpteam/` | 40 位十六進位字串 | `dcname` 區域選單 |

- 三類 ID 一律當字串。上游 `search/cwls.json` 正則能讀字母但型別標為 integer；Linkshell 整數也可能超過 JS 安全範圍。樣本長度不是正式規格。
- CWLS 的 `dcname` **省略與空值不同**。NA 省略時抽樣為 735 筆、首頁均為 North America，JP 首頁均為 Japan；NA 明傳 `dcname=` 則為 1,405 筆且跨四區。英文站指定 `_region_1` 可搜日本。選單對照：`_region_1` 日本、`_region_2` 北美、`_region_3` 歐洲、`_region_4` 大洋洲。建議對外用獨立 `region`，`dc` 仍只選語言。不要將 `.heading__cwls__dcname` 直接當遊戲資料中心。
- 基本資料與成員使用同一個 `/{id}/?page=N` 頁面。CWLS 61 人樣本，第一頁 50 人、第二頁 11 人；第二頁仍有名稱與 `.heading__cwls__formed > script`。第二頁沒有任何聯絡貝職銜節點，`LinkshellRank` 應可空，不應丟棄成員。兩種聯絡貝的 `members.json` 只在型別標記上有差異。
- NA CWLS 桌面搜尋 `div.entry` 命中 60 個節點，`.entry__link--line` 只有 50 個。應由符合路徑的 href 和名稱認定結果，不可把所有 `div.entry` 當有效列。行動版樣本只有 20 個連結，不能混用兩套分頁或 CSS。確認 PR 行動版的 `.frame__cwls__name` 可命中，但抽查頁面未找到其成員容器 `.linkshell_crossworld_linkshells`。

## 建議順序（未實作）

1. 先獨立處理 FC Leveling 錯位。若修改 parser 回傳內容，須考慮全域快取失效的代價。
2. CWLS、Linkshell 共用一套桌面版 member parser 和搜尋列解析。沿用 `src/parsers/search-parser.ts` 的分頁、空結果判斷，`src/index.ts` 的 `loadCached()`、上游錯誤轉換及 `FetchedAt`。搜尋不快取；搜尋參數依種類驗證，不將 `world` 靜默忽略。
3. 每種先提供一個帶 `page` 的詳情＋成員端點和一個搜尋端點。若前端需要 `/members`，用同一份解析結果投影，不多抓一次。KV key 帶類型、語言、字串 ID、頁碼；詳情和成員不分兩份寫入。
4. 共用契約測試，手寫匿名 NA/JP fixtures，涵蓋跨頁、無職銜、ID 前導零、超長整數、無結果與版型異常。PvP Team 另寫列解析，勿先抽象成任意 CSS 或 Zod 引擎。等輸出穩定再整理 OpenAPI。
