# admissions v3

把大学募集要项整理成带原文页码、经人工确认的数据，让留学生填一次条件就能看到能报哪些、什么时候截止。
需求见 [SPEC.md](SPEC.md)。

## 运行

```bash
pip install -r v3/requirements.txt
(cd v3/web && npm install && npm run build)
ADMIN_PASSWORD=自己定一个 python -m v3.server
```

打开 <http://127.0.0.1:8000> 是学生端，<http://127.0.0.1:8000/#/desk> 是审核台。第一次启动会把 `v3/data/` 里的数据全部作为草稿入库。

或者用 Docker（在仓库根目录）：

```bash
docker build -f v3/Dockerfile -t admissions .
docker run -p 8000:8000 -v admissions:/data -e ADMIN_PASSWORD=自己定一个 admissions
```

`/data` 里有数据库、PDF 和页面图像，要挂持久卷，不然重启后复审结果会丢。公网上要放在 HTTPS 后面。

| 环境变量 | 作用 |
|---|---|
| `ADMIN_PASSWORD` | 审核台密码。不设就每次启动随机生成，打印在终端里 |
| `V3_LOCAL` | 数据库、PDF 和图像的位置，默认 `v3/local` |
| `HOST` `PORT` | 默认 `127.0.0.1:8000` |
| `LLM_BASE_URL` `LLM_API_KEY` `LLM_MODEL` | 可选。任何提供 OpenAI 兼容接口、能看图的模型都行，用来自动抽取新学校 |

## 日常流程

1. **审**：审核台选一所大学，先点「下载原文图像」，然后逐格对照。电脑上 `Enter` 确认、`e` 修改、`i` 问大学、`s` 跳过、`u` 撤销。
2. **发布**：点「发布已审完的」，学生端立刻更新。没审完的单位会留下。
3. **加学校**：在审核台上传 PDF 让模型读；或者自己按 `v3/prompts/extract.md` 写成 JSON，用 `python -m v3.ingest` 入库。

在手机的预览页上审的结果：导出后在审核台导入，或者 `python -m v3.review --import 文件.json`。

命令行工具都还在，和网页共用同一个数据库：

```bash
python -m v3.ingest v3/data/meiji_2027.json      # 检查并入库
python -m v3.review --university hosei           # 在终端里复审
python -m v3.eval --sync --save "说明"           # 复审结果写进标准答案，算准确率
python -m v3.publish --preview                   # 给本地预览用：包含草稿，页面会标出来
```

开发：`python -m v3.server` 加上 `cd v3/web && npm run dev`。测试：`python -m pytest v3/tests`，`cd v3/web && npm test`。

## 现状（2026-12-22）

2027 年度，**全部还没有人工复审**，所以 `published.json` 是空的。

| 大学 | 报考单位 | 要复审的格数 | 备注 |
|---|---|---|---|
| 明治 | 17 | 112 | |
| 青山学院 | 14 | 55 | 不含英米文学科；要项没写学费 |
| 法政 | 18 | 57 | |
| 慶應義塾 | 5 | 38 | 不含医学部；学费是 2026 年度参考值 |
| 立教 | 14 | 52 | 只有書類選考型；学费是 2026 年度参考值 |

四所新学校的数据，AI 在 2026-12-23 对着原文图像逐页核过第二遍：分数、日期、金额、人数没有发现错误，补了材料清单和资格里漏写的例外。这**不能代替人工复审**：两遍都是同一个模型读的，同一种误读可能两遍都看不出来。

- 准确率：还没有。复审后由 `v3.eval` 计算，写在 `v3/eval/HISTORY.md`。
