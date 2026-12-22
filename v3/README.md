# admissions v3

把大学募集要项整理成带原文页码、经人工确认的数据，让留学生填一次条件就能看到能报哪些、什么时候截止。
需求见 [SPEC.md](SPEC.md)。

## 运行

```bash
pip install -r v3/requirements.txt

python -m v3.images 要项.pdf                     # PDF 转页面图像（存在 v3/local，不提交）
python -m v3.ingest v3/data/meiji_2027.json      # 检查并入库，全部是草稿。每所大学运行一次
python -m v3.review                              # 对照原文逐格确认
python -m v3.eval --sync --save "说明"           # 复审结果写进标准答案，算准确率
python -m v3.publish                             # 导出已确认的数据给学生端
```

学生端：

```bash
cd v3/web && npm install
python -m v3.publish --preview   # 在仓库根目录运行；想看草稿时用
npm run dev                      # 有 preview.json 就显示草稿，页面会标「未复审」
npm run build                    # 正式版，只读 published.json
```

测试：`python -m pytest v3/tests`，`cd v3/web && npm test`。

## 现状（2026-12-22）

2027 年度，**全部还没有人工复审**，所以 `published.json` 是空的。

| 大学 | 报考单位 | 要复审的格数 | 备注 |
|---|---|---|---|
| 明治 | 17 | 112 | |
| 青山学院 | 14 | 55 | 不含英米文学科；要项没写学费 |
| 法政 | 18 | 57 | |
| 慶應義塾 | 5 | 38 | 不含医学部；学费是 2026 年度参考值 |
| 立教 | 14 | 52 | 只有書類選考型；学费是 2026 年度参考值 |

- 准确率：还没有。复审后由 `v3.eval` 计算，写在 `v3/eval/HISTORY.md`。
