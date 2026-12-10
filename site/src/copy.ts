export type Lang = 'zh' | 'en' | 'ja';

export const LANGS: Lang[] = ['zh', 'en', 'ja'];

export const LANG_META: Record<
  Lang,
  {short: string; label: string; html: string; locale: string; path: string}
> = {
  zh: {short: '中', label: '简体中文', html: 'zh-CN', locale: 'zh_CN', path: '/'},
  en: {short: 'EN', label: 'English', html: 'en', locale: 'en_US', path: '/en/'},
  ja: {short: '日', label: '日本語', html: 'ja', locale: 'ja_JP', path: '/ja/'},
};

export interface Copy {
  meta: {title: string; description: string; ogTitle: string; ogDescription: string};
  ui: {
    copy: string;
    copied: string;
    language: string;
    nav: string;
    live: string;
    demo: string;
  };
  nav: {engines: string; spec: string; plates: string; api: string; download: string};
  hero: {
    kicker: string;
    title: [string, string, string];
    lead: string;
    download: string;
    github: string;
    note: string;
    versionNote: string;
    log: {label: string; value: string}[];
    path: {client: string; gateway: string; engine: string; model: string};
    imageAlt: string;
  };
  engines: {
    title: string;
    lead: string;
    rows: string[];
    hot: string;
    restart: string;
  };
  spec: {
    title: string;
    lead: string;
    items: {title: string; body: string}[];
  };
  plates: {
    title: string;
    lead: string;
    labels: string[];
    captions: string[];
    altPrefix: string;
  };
  api: {
    title: string;
    lead: string;
    baseLabel: string;
    endpoints: {method: string; path: string; label: string}[];
    clientsLabel: string;
    clients: string[];
    demoTitle: string;
    demoPrompt: string;
    demoReply: string;
    demoNote: string;
    sampleBar: string;
    sampleNote: string;
  };
  download: {
    title: string;
    lead: string;
    primary: string;
    secondary: string;
    req: string;
    note: string;
  };
  footer: {
    product: string;
    resources: string;
    links: {engines: string; spec: string; plates: string; api: string; download: string};
    releases: string;
    issues: string;
    local: string;
    noTracking: string;
  };
}

export const copy: Record<Lang, Copy> = {
  zh: {
    meta: {
      title: 'flashCat — Mac 上的本地模型控制台 · flashXLab',
      description:
        '一台 Mac、四个引擎、一个地址：装引擎、下模型、对话，并对外提供 OpenAI 与 Claude 接口。模型与数据留在本机。',
      ogTitle: 'flashCat — Mac 上的本地模型控制台',
      ogDescription: '一台 Mac、四个引擎、一个地址，全部本地运行。',
    },
    ui: {
      copy: '复制',
      copied: '已复制',
      language: '语言',
      nav: '章节导航',
      live: '实时',
      demo: '演示',
    },
    nav: {
      engines: '引擎',
      spec: '规格',
      plates: '图版',
      api: '接口',
      download: '下载',
    },
    hero: {
      kicker: '技术规格',
      title: ['一台 Mac，', '四个引擎，', '一个地址。'],
      lead:
        '安装引擎、下载模型、对话，并把本机变成任何客户端都能接入的 OpenAI 与 Claude 接口。模型与数据留在这台 Mac 上。',
      download: '下载 .dmg',
      github: 'GitHub',
      note: '免费，MIT 许可。',
      versionNote: '版本号实时读取 GitHub Releases',
      log: [
        {label: '网关', value: '127.0.0.1:9000'},
        {label: '引擎', value: 'oMLX :8100'},
        {label: '模型', value: 'Qwen3-30B-A3B-4bit'},
        {label: '解码', value: '41.6 tok/s'},
      ],
      path: {client: '客户端', gateway: '网关', engine: '引擎', model: '模型'},
      imageAlt: 'flashCat 概览页截图',
    },
    engines: {
      title: '四个运行时',
      lead: '端口按引擎分段；网关固定 9000，换引擎不改地址。',
      rows: [
        '单模型 GGUF 运行时，支持 DFlash2 草稿头与视觉。',
        '通用 MLX 引擎，多模型热切换，MTP / DFlash2 按模型配置。',
        'Qwen MTP 投机解码的单模型运行时。',
        '原生 MLX / GGUF 引擎，支持图像与语音模型，无需 Python。',
      ],
      hot: '热切换',
      restart: '重启切换',
    },
    spec: {
      title: '规格',
      lead: '下面这些事都在这台 Mac 上完成。',
      items: [
        {title: '模型', body: '从 Hugging Face、HF-Mirror 或 ModelScope 搜索下载，GGUF 按量化选择；一份权重可共享给多个引擎。'},
        {title: '对话', body: '流式输出、思考块、图片输入与视频生成；会话历史存在本机。'},
        {title: '生成与画廊', body: '图片与视频作品自动进画廊，按类型分栏，文件留在本机目录。'},
        {title: '概览', body: '预填充与解码读数及 60 秒曲线、上下文与内存占用、活跃请求与最近记录。'},
        {title: '日志', body: '按来源与级别筛选、搜索、暂停跟随；引擎 stdout 实时进入。'},
        {title: '数据', body: '设置、对话与权重都在 ~/Library/Application Support/flashCat；接口只监听回环地址。'},
      ],
    },
    plates: {
      title: '图版',
      lead: '截图由应用代码渲染，与运行中一致。',
      labels: ['对话', '概览', '设置'],
      captions: [
        '流式输出、思考块、Markdown 与代码块；输入卡支持图片与视频模式。',
        '预填充与解码速率、上下文与内存占用、活跃请求与最近记录。',
        '引擎、模型、画廊、日志与通用设置都在设置页内分区。',
      ],
      altPrefix: 'flashCat 图版：',
    },
    api: {
      title: '本机接口',
      lead: 'OpenAI 与 Claude 客户端填上地址即可用，Key 任意。',
      baseLabel: 'Base URL',
      endpoints: [
        {method: 'POST', path: '/v1/chat/completions', label: 'OpenAI'},
        {method: 'POST', path: '/v1/messages', label: 'Claude'},
        {method: 'GET', path: '/v1/models', label: '模型列表'},
      ],
      clientsLabel: '可用客户端',
      clients: ['Cursor', 'Zed', 'Continue', 'Claude Code', 'Open WebUI', 'Cherry Studio'],
      demoTitle: '流式演示',
      demoPrompt: '这台机器上你能做什么？',
      demoReply:
        '我可以装引擎、下模型、回答问题——都在这台 Mac 上完成，不出本机。',
      demoNote: '演示 · 非真实请求',
      sampleBar: 'curl',
      sampleNote: '流式、用量与错误按原协议返回。',
    },
    download: {
      title: '下载',
      lead: '免费版，无账号与额度。',
      primary: '下载 .dmg',
      secondary: '全部版本',
      req: 'Apple Silicon · macOS 12.0 或更高 · 应用约 28 MB',
      note: '应用为 ad-hoc 签名，未经 Apple 公证：首次打开被拦截时，右键 flashCat → 打开。',
    },
    footer: {
      product: '章节',
      resources: '资源',
      links: {engines: '引擎', spec: '规格', plates: '图版', api: '接口', download: '下载'},
      releases: '更新日志',
      issues: '问题反馈',
      local: '模型、对话与权重都留在本机。',
      noTracking: '本站为纯静态页面，不收集访问数据。',
    },
  },

  en: {
    meta: {
      title: 'flashCat — local model console for Mac · flashXLab',
      description:
        'One Mac, four engines, one address: install runtimes, download models, chat, and serve OpenAI and Claude APIs. Models and data stay local.',
      ogTitle: 'flashCat — local model console for Mac',
      ogDescription: 'One Mac, four engines, one address. Everything runs locally.',
    },
    ui: {
      copy: 'Copy',
      copied: 'Copied',
      language: 'Language',
      nav: 'Section navigation',
      live: 'live',
      demo: 'demo',
    },
    nav: {
      engines: 'Engines',
      spec: 'Spec',
      plates: 'Plates',
      api: 'API',
      download: 'Download',
    },
    hero: {
      kicker: 'SPECIMEN',
      title: ['One Mac,', 'four engines,', 'one address.'],
      lead:
        'Install runtimes, download models, chat, and serve OpenAI and Claude APIs from the same machine. Models and data stay on this Mac.',
      download: 'Download .dmg',
      github: 'GitHub',
      note: 'Free, MIT licensed.',
      versionNote: 'Version read live from GitHub Releases',
      log: [
        {label: 'gateway', value: '127.0.0.1:9000'},
        {label: 'engine', value: 'oMLX :8100'},
        {label: 'model', value: 'Qwen3-30B-A3B-4bit'},
        {label: 'decode', value: '41.6 tok/s'},
      ],
      path: {client: 'Client', gateway: 'Gateway', engine: 'Engine', model: 'Model'},
      imageAlt: 'flashCat overview screenshot',
    },
    engines: {
      title: 'Four runtimes',
      lead: 'Ports are segmented per engine; the gateway stays on 9000, so switching engines never changes the address.',
      rows: [
        'Single-model GGUF runtime with DFlash2 draft heads and vision.',
        'General MLX engine with hot model switching; MTP / DFlash2 per model.',
        'Single-model runtime for Qwen MTP speculative decoding.',
        'Native MLX / GGUF engine with image and speech models, no Python.',
      ],
      hot: 'hot switch',
      restart: 'restart',
    },
    spec: {
      title: 'Spec',
      lead: 'Everything below runs on this Mac.',
      items: [
        {title: 'Models', body: 'Search and download from Hugging Face, HF-Mirror or ModelScope; GGUF quantization selectable; one copy of weights shared across engines.'},
        {title: 'Chat', body: 'Streaming, thinking blocks, image input and video generation; history stays local.'},
        {title: 'Generation', body: 'Images and videos collect in a gallery by type; files stay in local folders.'},
        {title: 'Overview', body: 'Prefill and decode readouts with a 60-second curve, context and memory usage, active requests and recent records.'},
        {title: 'Logs', body: 'Filter by source and level, search, pause follow; engine stdout streams in live.'},
        {title: 'Data', body: 'Settings, conversations and weights live in ~/Library/Application Support/flashCat; the API only listens on loopback.'},
      ],
    },
    plates: {
      title: 'Plates',
      lead: 'Screenshots are rendered from the app code, same as running.',
      labels: ['Chat', 'Overview', 'Settings'],
      captions: [
        'Streaming, thinking blocks, Markdown and code blocks; the input card handles images and video mode.',
        'Prefill and decode rates, context and memory usage, active requests and recent records.',
        'Engines, models, gallery, logs and general settings live as sections inside Settings.',
      ],
      altPrefix: 'flashCat plate: ',
    },
    api: {
      title: 'Local API',
      lead: 'Point any OpenAI or Claude client at it; the key can be anything.',
      baseLabel: 'Base URL',
      endpoints: [
        {method: 'POST', path: '/v1/chat/completions', label: 'OpenAI'},
        {method: 'POST', path: '/v1/messages', label: 'Claude'},
        {method: 'GET', path: '/v1/models', label: 'Models'},
      ],
      clientsLabel: 'Works with',
      clients: ['Cursor', 'Zed', 'Continue', 'Claude Code', 'Open WebUI', 'Cherry Studio'],
      demoTitle: 'Streaming demo',
      demoPrompt: 'What can you do on this machine?',
      demoReply:
        'I can install engines, download models and answer questions — all on this Mac, nothing leaves it.',
      demoNote: 'demo · not a real request',
      sampleBar: 'curl',
      sampleNote: 'Streaming, usage and errors follow the original protocols.',
    },
    download: {
      title: 'Download',
      lead: 'Free, no account, no quota.',
      primary: 'Download .dmg',
      secondary: 'All releases',
      req: 'Apple Silicon · macOS 12.0 or newer · about 28 MB',
      note: 'The app is ad-hoc signed, not notarized: if Gatekeeper blocks it, right-click flashCat → Open.',
    },
    footer: {
      product: 'Sections',
      resources: 'Resources',
      links: {engines: 'Engines', spec: 'Spec', plates: 'Plates', api: 'API', download: 'Download'},
      releases: 'Releases',
      issues: 'Issues',
      local: 'Models, conversations and weights stay on this machine.',
      noTracking: 'This site is fully static and collects no visit data.',
    },
  },

  ja: {
    meta: {
      title: 'flashCat — Mac 上面的ローカルモデルコンソール · flashXLab',
      description:
        'Mac 1台、エンジン4つ、アドレス1つ：ランタイム导入、モデル取得、チャット、OpenAI と Claude API の提供。モデルとデータは手元に残る。',
      ogTitle: 'flashCat — Mac 上面的ローカルモデルコンソール',
      ogDescription: 'Mac 1台、エンジン4つ、アドレス1つ。すべてローカルで動く。',
    },
    ui: {
      copy: 'コピー',
      copied: 'コピーしました',
      language: '言語',
      nav: 'セクションナビ',
      live: 'ライブ',
      demo: 'デモ',
    },
    nav: {
      engines: 'エンジン',
      spec: '仕様',
      plates: 'プレート',
      api: 'API',
      download: 'ダウンロード',
    },
    hero: {
      kicker: '技術仕様',
      title: ['Mac 1台、', 'エンジン4つ、', 'アドレス1つ。'],
      lead:
        'ランタイムの导入、モデルの取得、チャット、そして同じマシンから OpenAI と Claude API を提供する。モデルとデータはこの Mac に残る。',
      download: '.dmg をダウンロード',
      github: 'GitHub',
      note: '無料、MIT ライセンス。',
      versionNote: 'バージョンは GitHub Releases からリアルタイムに取得',
      log: [
        {label: 'ゲートウェイ', value: '127.0.0.1:9000'},
        {label: 'エンジン', value: 'oMLX :8100'},
        {label: 'モデル', value: 'Qwen3-30B-A3B-4bit'},
        {label: 'デコード', value: '41.6 tok/s'},
      ],
      path: {client: 'クライアント', gateway: 'ゲートウェイ', engine: 'エンジン', model: 'モデル'},
      imageAlt: 'flashCat 概要ページのスクリーンショット',
    },
    engines: {
      title: '4 つのランタイム',
      lead: 'ポートはエンジンごとに分割。ゲートウェイは 9000 固定で、エンジンを切り替えてもアドレスは変わらない。',
      rows: [
        '単一モデルの GGUF ランタイム。DFlash2 ドラフトヘッドとビジョンに対応。',
        '汎用 MLX エンジン。複数モデルのホット切替、MTP / DFlash2 はモデルごと。',
        'Qwen MTP 投机 decoding 专用的单模型ランタイム。',
        'ネイティブ MLX / GGUF エンジン。画像と音声モデルに対応、Python 不要。',
      ],
      hot: 'ホット切替',
      restart: '再起動',
    },
    spec: {
      title: '仕様',
      lead: '以下はすべてこの Mac 上で完結する。',
      items: [
        {title: 'モデル', body: 'Hugging Face、HF-Mirror、ModelScope から検索・取得。GGUF は量子化を選択。1 部の重みを複数エンジンで共有。'},
        {title: 'チャット', body: 'ストリーミング、思考ブロック、画像入力、動画生成。履歴は手元に保存。'},
        {title: '生成', body: '画像と動画は自動的にギャラリーへ。タイプごとに整理、ファイルはローカルに保存。'},
        {title: '概要', body: 'プリフィルとデコードの読み取り値と 60 秒カーブ、コンテキストとメモリ使用量、アクティブなリクエスト。'},
        {title: 'ログ', body: 'ソースとレベルで絞り込み、検索、フォロー停止。エンジン stdout をリアルタイム表示。'},
        {title: 'データ', body: '設定、会話、重みは ~/Library/Application Support/flashCat に。API はループバックのみでリッスン。'},
      ],
    },
    plates: {
      title: 'プレート',
      lead: 'スクリーンショットはアプリのコードからレンダリングしており、実行中と同一。',
      labels: ['チャット', '概要', '設定'],
      captions: [
        'ストリーミング、思考ブロック、Markdown、コードブロック。入力カードは画像と動画モードに対応。',
        'プリフィルとデコード速度、コンテキストとメモリ使用量、アクティブなリクエストと直近の記録。',
        'エンジン、モデル、ギャラリー、ログ、一般設定はすべて設定ページ内のセクション。',
      ],
      altPrefix: 'flashCat プレート：',
    },
    api: {
      title: 'ローカル API',
      lead: 'OpenAI または Claude クライアントにアドレスを設定するだけ。キーは何でもよい。',
      baseLabel: 'Base URL',
      endpoints: [
        {method: 'POST', path: '/v1/chat/completions', label: 'OpenAI'},
        {method: 'POST', path: '/v1/messages', label: 'Claude'},
        {method: 'GET', path: '/v1/models', label: 'モデル一覧'},
      ],
      clientsLabel: '対応クライアント',
      clients: ['Cursor', 'Zed', 'Continue', 'Claude Code', 'Open WebUI', 'Cherry Studio'],
      demoTitle: 'ストリーミング・デモ',
      demoPrompt: 'このマシンでできることは？',
      demoReply:
        'エンジンの导入、モデルの取得、質問への回答——すべてこの Mac 上で完結します。',
      demoNote: 'デモ · 実際のリクエストではありません',
      sampleBar: 'curl',
      sampleNote: 'ストリーミング、使用量、エラーは元のプロトコルに従う。',
    },
    download: {
      title: 'ダウンロード',
      lead: '無料。アカウントとクォータなし。',
      primary: '.dmg をダウンロード',
      secondary: 'すべてのバージョン',
      req: 'Apple Silicon · macOS 12.0 以上 · 約 28 MB',
      note: 'アプリは ad-hoc 署名で未公証。遮断された場合は flashCat を右クリック → 開く。',
    },
    footer: {
      product: 'セクション',
      resources: 'リソース',
      links: {engines: 'エンジン', spec: '仕様', plates: 'プレート', api: 'API', download: 'ダウンロード'},
      releases: '更新履歴',
      issues: '問題報告',
      local: 'モデル、会話、重みはすべて手元に残る。',
      noTracking: '本サイトは完全な静的ページで、アクセスデータを収集しない。',
    },
  },
};