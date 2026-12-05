# flashCat 插件包

每个子目录是一个独立插件。App 启动时扫描两个位置，用户目录优先：

| 位置 | 用途 |
| --- | --- |
| `flashCat.app/Contents/Resources/plugins` | 随 App 分发（只读） |
| `~/Library/Application Support/flashCat/plugins` | 用户安装；卸掉目录即卸载 |

安装 = 把插件目录放进去；卸载 = 删除目录。**不需要改 App 二进制，也不需要重启**
（设置 → 插件 → 重新扫描；不点也会在下次启动时生效）。

## 目录结构

```
com.flashcat.toolbox/
└── plugin.json
```

`plugin.json` 是 Host 读取的唯一入口。插件不包含可执行代码：工具、权限、
侧栏展示参数都是声明式数据，由 Host 渲染、授权和执行。

## `plugin.json`

```jsonc
{
  "schemaVersion": 1,
  "id": "com.example.my-plugin",       // 必填，字母/数字/点/下划线/短横线
  "name": "我的插件",                   // 必填，最长 80
  "version": "0.1.0",                   // 必填；升级会重放工具定义
  "summary": "一句话说明。",             // 最长 600
  "icon": "puzzlepiece.extension",      // SF Symbol，可省略
  "detail": "generic",                  // toolbox | workspaces | generic
  "capabilities": ["agentTools"],       // sidebar | agentTools | toolManagement | context
  "permissions": [
    {
      "id": "workspace.read",
      "title": "读取",
      "detail": "只读当前工作目录。",
      "mode": "automatic"                // automatic | ask | denied
    }
  ],
  "sidebar": {                          // capabilities 含 sidebar 时必填
    "title": "任务列表",
    "generalGroupTitle": "普通对话",
    "generalGroupID": "com.flashcat.conversations.general"
  },
  "tools": []                           // capabilities 含 agentTools 时至少一个
}
```

### 工具定义

工具复用 App 内的配方格式：

```json
{
  "id": "fs.read",
  "title": "读取文件",
  "summary": "读取工作目录内的 UTF-8 文本文件。",
  "parameters": [
    { "name": "path", "detail": "相对路径", "type": "string", "required": true }
  ],
  "steps": [
    { "operation": "fs.read", "arguments": { "path": "{{path}}" }, "output": "content" }
  ]
}
```

可用的 `operation` 由 Host 提供：`fs.list`、`fs.read`、`fs.search`、`fs.stat`、
`fs.write`、`fs.copy`、`fs.move`、`fs.mkdir`、`fs.delete`、`filter.extensions`、
`template`、`web.search`、`web.fetch`。写入类操作每次执行前都会请求用户确认；
`web.*` 只读，不需要工作目录，读取网页时会拒绝本机与内网地址。

`metaAction`（`list` / `get` / `create` / `update` / `delete` / `test`）是
Host 内置的工具管理入口，配方步骤必须为空。

## 失败隔离

- 缺少 `plugin.json`、JSON 写错、id 重复、未知 schema 版本：只记录一条
  issue，其他插件和 App 照常启动。
- 未知 `capabilities` 会被忽略并给出警告，方便旧版 App 加载新插件。
- 插件停用或目录被删除后，对应能力消失：侧栏回退时间分组，对话不再注册
  该插件的工具；会话、历史与自定义工具数据都不受影响。

## 开发时跳过内置插件

```sh
FLASHCAT_PLUGINS_DISABLE=1 ./flashCat            # 当成一个插件都没装
FLASHCAT_PLUGINS_DIR=/tmp/my-plugins ./flashCat  # 只扫描指定目录
```
