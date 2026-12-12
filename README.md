# RoundMentor

RoundMentor 是一个面向 AI 应用开发岗的模拟面试系统。输入岗位描述（JD），可选上传简历，即可开始一场会根据回答动态追问的技术面试。结束后可以回看会话、查看分项评分，并导出报告。

![RoundMentor 实时面试界面，左侧显示进度和技能标签，右侧显示对话与回答输入框](images/实时面试.png)

## 使用流程

1. **登录或注册。** 会话、历史记录和报告归属当前账号。
2. **创建面试。** 填写目标岗位 JD，选择模式和每题追问上限。简历为可选项，支持 PDF、PNG、JPG 和 JPEG。
3. **实时答题。** 根据回答进入追问或下一题。可以提前结束，也可以从历史记录继续未完成的面试。
4. **查看和导出报告。** 提前结束时，系统可根据已经评估的回答生成阶段性报告。已有报告可以下载为 Markdown，或通过浏览器打印并保存为 PDF。打印窗口被拦截时提供 HTML 下载。

| 模式 | 面试内容 | 报告侧重点 |
| --- | --- | --- |
| 练习模式（`practice`） | 围绕 JD 核心技能出题，可按回答追问。 | 得分、遗漏知识点、参考答案和学习建议。 |
| 专业面试（`professional`） | 以 JD 为基础，有简历时结合项目经历。一面侧重技术深度，二面侧重技术广度与系统设计。 | 技能表现、优势与改进建议，完整双轮报告还包含轮次评分。 |

<details>
<summary>登录与注册</summary>

![登录与注册界面](images/登录注册.png)

</details>

<details>
<summary>开始面试</summary>

![创建面试界面，包含 JD、面试模式、追问上限和简历上传](images/开始面试.png)

</details>

<details>
<summary>历史记录</summary>

![历史记录界面，显示会话状态、筛选条件和继续面试入口](images/历史面试.png)

</details>

<details>
<summary>评估报告</summary>

![评估报告界面，包含综合得分、技能评分、优势和导出入口](images/查看报告.png)

</details>

## 快速启动

### Docker Compose

Compose 启动 Web（React/Nginx）、API（FastAPI）、PostgreSQL/pgvector 和 Redis 四个服务。

```bash
git clone https://github.com/yesterre/RoundMentor.git
cd RoundMentor
```

首次启动前，将根目录的 [.env.example](.env.example) 复制为 `.env`，填写模型配置。使用已有工作目录时，直接编辑现有的 `.env`。

| 配置 | 用途 |
| --- | --- |
| `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL` | 出题、追问和评估使用的 OpenAI 兼容接口。 |
| `EMBEDDING_API_KEY`、`EMBEDDING_BASE_URL`、`EMBEDDING_MODEL` | 题库向量化与检索。按模型服务商填写。 |
| `VISION_API_KEY`、`VISION_BASE_URL`、`VISION_MODEL` | 图片简历和 PDF 的 OCR 回退。未单独配置密钥或地址时，分别沿用 LLM 的对应配置。 |
| `AUTH_SECRET_KEY`、`POSTGRES_PASSWORD` | JWT 签名密钥和数据库密码。部署前替换模板值，数据库密码使用 URL 安全字符。 |

在仓库根目录构建镜像、初始化题库索引并启动服务。初始化会调用配置的 Embedding 接口。

```bash
docker compose build
docker compose run --rm api python -m scripts.init_vector_store
docker compose up -d
```

- Web 界面默认在 <http://127.0.0.1>，可通过 `WEB_PORT` 更改端口。
- 健康检查默认在 <http://127.0.0.1/health>。
- FastAPI 接口文档默认在 <http://127.0.0.1:8000/docs>，API 宿主端口由 `API_HOST_PORT` 配置。

域名、反向代理与生产配置见 [部署指南](DEPLOYMENT.md)。

### 本地开发

使用 Python 3.11 和 Node.js 22 可与容器版本保持一致。根目录的 `.env` 沿用上面的模型配置。先在仓库根目录创建虚拟环境。

```bash
python -m venv .venv
```

在 Windows PowerShell 中运行 `.\.venv\Scripts\Activate.ps1`，在 macOS/Linux 中运行 `source .venv/bin/activate`。激活后安装依赖、初始化题库并启动后端。

```bash
pip install -r requirements.txt
python -m scripts.init_vector_store
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

另开终端启动前端。

```bash
cd web
npm ci
npm run dev
```

打开 <http://127.0.0.1:5173>。前端默认连接 `http://127.0.0.1:8000/api`，需要换地址时可在 `web/.env.local` 中设置 `VITE_API_BASE_URL`。

## 实现概览

- **浏览器与 API。** React、TypeScript 和 Vite 提供面试工作台。FastAPI 通过 REST 管理认证、会话及报告，通过 WebSocket 发送完整题目、追问和处理状态。
- **面试编排。** LangGraph 根据模式组织岗位分析、问题规划、回答评估和报告生成，通过 checkpoint 保存流程状态。
- **检索与长期记忆。** 题库使用 ChromaDB 向量检索和 BM25，结合 RRF、多查询、元数据重排及父子块检索。长期记忆单独保存用户画像和面试弱项等信息。
- **运行时增强。** Compose 中的 Redis 提供限流、回答并发锁、在线状态和会话／报告缓存。

| 运行方式 | LangGraph checkpoint | 面试会话 | 长期记忆 | 题库索引 |
| --- | --- | --- | --- | --- |
| 本地 Python 默认配置 | `MemorySaver` | 进程内存 | SQLite + ChromaDB | ChromaDB |
| Docker Compose | PostgreSQL | PostgreSQL | PostgreSQL + pgvector | ChromaDB |

### 常用接口

REST 受保护接口使用 `Authorization: Bearer <JWT>`。WebSocket 入口为 `/api/ws/interview/{session_id}`，通过 `token` 查询参数传入当前账号的 JWT。

| 用途 | 请求 |
| --- | --- |
| 注册、登录、获取用户 | `POST /api/auth/register`、`POST /api/auth/login`、`GET /api/auth/me` |
| 创建面试 | `POST /api/interview/start`（JSON）或 `POST /api/interview/start-with-resume`（multipart） |
| 查询历史和会话 | `GET /api/interview/sessions`、`GET /api/interview/session/{session_id}` |
| 查看报告 | `GET /api/interview/report/{session_id}` |
| 导出报告 | `GET /api/interview/report/{session_id}/export?format=markdown`，或使用 `format=pdf` 获取供浏览器打印的 HTML |

完整 REST 参数见运行中的 Swagger UI（`/docs`）。实时消息结构见 [WebSocket 路由](app/api/interview_ws.py)。

## 项目导航

| 目录 | 内容 |
| --- | --- |
| [`web/`](web/) | React 前端和 Nginx 配置 |
| [`app/`](app/) | FastAPI 路由、LangGraph、简历解析、RAG 和会话服务 |
| [`data/`](data/) | 题库、知识条目、示例 JD 和评估数据 |
| [`scripts/`](scripts/) | 向量库初始化、检索和生成评估、CLI 调试 |
| [`tests/`](tests/) | API、会话持久化、简历解析及其他自动化测试 |
| [`docs/`](docs/) | 架构、RAG、评分及运行设计 |
| [`images/`](images/) | 项目界面截图 |

## 测试与评估

安装依赖后，可在仓库根目录运行后端测试和前端构建检查。

```bash
python -m pytest
npm --prefix web run build
```

配置好模型并初始化题库后，可运行检索评估与 RAGAS 生成评估。

```bash
python -m scripts.evaluate_retrieval
python -m scripts.evaluate_ragas --variant full --answer-source generated --metrics core
```

进一步阅读 [系统架构](docs/architecture.md)、[RAG 检索设计](docs/rag_design.md)、[RAG 评估报告](docs/rag_eval_report.md) 和 [评分标准](docs/scoring_rubric.md)。


