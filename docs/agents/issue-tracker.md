# 本地 Markdown 議題追蹤

每個功能使用一個 `.scratch/<feature>/` 目錄。

- 規格存放在 `.scratch/<feature>/spec.md`。
- 每張票券各存一個檔案，使用 `.scratch/<feature>/issues/<NN>-<slug>.md`，從 `01` 開始編號。
- 用 `Blocked by:` 記錄阻擋此票券的其他票券編號。
- 在票券底部的 `## Comments` 段落追加討論與回覆。

當 skill 要發佈規格或票券時，建立對應的本地檔案。要讀取票券時，使用提供的檔案路徑，或依功能與票券編號找到檔案。
