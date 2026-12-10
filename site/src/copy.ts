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
    theme: string;
    language: string;
    nav: string;
  };
  nav: {features: string; engines: string; screens: string; api: string; download: string};
  hero: {
    title: [string, string];
    lead: string;
    download: string;
    github: string;
    note: string;
    caption: string;
    imageAlt: string;
  };
  highlights: {
    eyebrow: string;
    title: string;
    lead: string;
    items: {title: string; body: string}[];
  };
  engines: {
    eyebrow: string;
    title: string;
    lead: string;
    gateway: string;
    rows: string[];
    hot: string;
    restart: string;
  };
  screens: {
    eyebrow: string;
    title: string;
    lead: string;
    labels: string[];
    captions: string[];
    altPrefix: string;
  };
  api: {
    eyebrow: string;
    title: string;
    lead: string;
    baseLabel: string;
    endpoints: {method: string; path: string; label: string}[];
    clientsLabel: string;
    clients: string[];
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
    links: {features: string; engines: string; screens: string; download: string};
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
        '在 Mac 上安装推理引擎、下载模型、对话，并把本机变成 OpenAI 与 Claude 接口。模型与数据留在本机。',
      ogTitle: 'flashCat — Mac 上的本地模型控制台',
      ogDescription: '装引擎、下模型、对话，并通过一个本机地址对外提供接口。',
    },
    ui: {
      copy: '复制',
      copied: '已复制',
      theme: '切换外观',
      language: '语言',
      nav: '页面导航',
    },
    nav: {
      features: '功能',
      engines: '引擎',
      screens: '界面',
      api: '接口',
      download: '下载',
    },
    hero: {
      title: ['Mac 上的', '本地模型控制台'],
      lead: '安装引擎、下载模型、对话，并通过一个本机地址向任何客户端提供 OpenAI 与 Claude 接口。',
      download: '下载 .dmg',
      github: 'GitHub',
      note: '免费，MIT 许可。模型与对话留在本机。',
      caption: '概览页',
      imageAlt: 'flashCat 概览页截图',
    },
    highlights: {
      eyebrow: '功能',
      title: '一个窗口：引擎、模型、对话与本机接口。',
      lead: '下面这些事都在这台 Mac 上完成。',
      items: [
        {title: '引擎', body: 'Splash、oMLX、MTPLX、MLX-Serve 四个运行时，应用内安装与更新，端口自动分配。'},
        {title: '接口', body: 'OpenAI 与 Claude 两种协议共用 127.0.0.1:9000，API Key 不校验。'},
        {title: '模型', body: '从 Hugging Face 或 ModelScope 搜索下载，GGUF 可选量化；一份权重可共享给多个引擎。'},
        {title: '对话', body: '流式输出、思考块、图片输入与视频生成；会话历史存在本机。'},
        {title: '画廊', body: '生成的图片与视频自动进画廊，文件留在本机目录。'},
        {title: '概览与日志', body: '预填充与解码速率、上下文与内存占用、逐请求记录与引擎日志。'},
      ],
    },
    engines: {
      eyebrow: '引擎',
      title: '四个运行时',
      lead: '端口按引擎分段；网关固定 9000，换引擎不改地址。',
      gateway: '本机网关',
      rows: [
        '单模型 GGUF 运行时，支持 DFlash2 草稿头与视觉。',
        '通用 MLX 引擎，多模型热切换。',
        'Qwen MTP 投机解码的单模型运行时。',
        '原生 MLX / GGUF 引擎，支持图像与语音模型。',
      ],
      hot: '热切换',
      restart: '重启切换',
    },
    screens: {
      eyebrow: '界面',
      title: '三个页面',
      lead: '截图由应用代码渲染，与运行中一致。',
      labels: ['对话', '概览', '设置'],
      captions: [
        '流式输出、思考块、Markdown 与代码块；输入卡支持图片与视频模式。',
        '预填充与解码速率、上下文与内存占用、活跃请求与最近记录。',
        '引擎、模型、画廊、日志与通用设置都在设置页内分区。',
      ],
      altPrefix: 'flashCat 界面：',
    },
    api: {
      eyebrow: '接口',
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
      product: '产品',
      resources: '资源',
      links: {features: '功能', engines: '引擎', screens: '界面', download: '下载'},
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
        'Install inference engines, download models and chat on a Mac, and serve OpenAI and Claude APIs from the same machine. Models and data stay local.',
      ogTitle: 'flashCat — local model console for Mac',
      ogDescription: 'Engines, models, chat and one local address for any client.',
    },
    ui: {
      copy: 'Copy',
      copied: 'Copied',
      theme: 'Toggle appearance',
      language: 'Language',
      nav: 'Page navigation',
    },
    nav: {
      features: 'Features',
      engines: 'Engines',
      screens: 'Screens',
      api: 'API',
      download: 'Download',
    },
    hero: {
      title: ['A local model console', 'for Mac'],
      lead: 'Install engines, download models, chat, and serve OpenAI and Claude APIs from one local address.',
      download: 'Download .dmg',
      github: 'GitHub',
      note: 'Free, MIT licensed. Models and conversations stay on this Mac.',
      caption: 'Overview',
      imageAlt: 'flashCat overview screenshot',
    },
    highlights: {
      eyebrow: 'Features',
      title: 'One window: engines, models, chat and a local API.',
      lead: 'Everything below runs on this Mac.',
      items: [
        {title: 'Engines', body: 'Splash, oMLX, MTPLX and MLX-Serve runtimes, installed and updated in-app, ports assigned automatically.'},
        {title: 'API', body: 'OpenAI and Claude protocols share 127.0.0.1:9000; API keys are not checked.'},
        {title: 'Models', body: 'Search and download from Hugging Face or ModelScope, GGUF quantization selectable; one copy of weights can be shared across engines.'},
        {title: 'Chat', body: 'Streaming, thinking blocks, image input and video generation; history stays on this machine.'},
        {title: 'Gallery', body: 'Generated images and videos collect in a gallery, files kept in local folders.'},
        {title: 'Overview and logs', body: 'Prefill and decode rates, context and memory usage, per-request records and engine logs.'},
      ],
    },
    engines: {
      eyebrow: 'Engines',
      title: 'Four runtimes',
      lead: 'Ports are segmented per engine; the gateway stays on 9000, so switching engines never changes the address.',
      gateway: 'Local gateway',
      rows: [
        'Single-model GGUF runtime with DFlash2 draft heads and vision.',
        'General MLX engine with hot model switching.',
        'Single-model runtime for Qwen MTP speculative decoding.',
        'Native MLX / GGUF engine with image and speech models.',
      ],
      hot: 'hot switch',
      restart: 'restart',
    },
    screens: {
      eyebrow: 'Screens',
      title: 'Three pages',
      lead: 'Screenshots are rendered from the app code, same as running.',
      labels: ['Chat', 'Overview', 'Settings'],
      captions: [
        'Streaming, thinking blocks, Markdown and code blocks; the input card handles images and video mode.',
        'Prefill and decode rates, context and memory usage, active requests and recent records.',
        'Engines, models, gallery, logs and general settings live as sections inside Settings.',
      ],
      altPrefix: 'flashCat screen: ',
    },
    api: {
      eyebrow: 'API',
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
      product: 'Product',
      resources: 'Resources',
      links: {features: 'Features', engines: 'Engines', screens: 'Screens', download: 'Download'},
      releases: 'Releases',
      issues: 'Issues',
      local: 'Models, conversations and weights stay on this machine.',
      noTracking: 'This site is fully static and collects no visit data.',
    },
  },

  ja: {
    meta: {
      title: 'flashCat — Mac 向きのローカルモデルコンソール · flashXLab',
      description:
        'Mac に推論エンジンを入れ、モデルをダウンロードし、チャットする。同じマシンから OpenAI と Claude の API を提供する。モデルとデータは手元に残る。',
      ogTitle: 'flashCat — Mac 向きのローカルモデルコンソール',
      ogDescription: 'エンジン、モデル、チャットと 1 つのローカルアドレス。',
    },
    ui: {
      copy: 'コピー',
      copied: 'コピーしました',
      theme: '外観の切り替え',
      language: '言語',
      nav: 'ページナビゲーション',
    },
    nav: {
      features: '機能',
      engines: 'エンジン',
      screens: '画面',
      api: 'API',
      download: 'ダウンロード',
    },
    hero: {
      title: ['Mac 向きの', 'ローカルモデルコンソール'],
      lead: 'エンジンのインストール、モデルのダウンロード、チャット、そして 1 つのローカルアドレスから OpenAI と Claude API を提供する。',
      download: '.dmg をダウンロード',
      github: 'GitHub',
      note: '無料、MIT ライセンス。モデルと会話はこの Mac に残る。',
      caption: '概要ページ',
      imageAlt: 'flashCat 概要ページのスクリーンショット',
    },
    highlights: {
      eyebrow: '機能',
      title: '1 つのウィンドウ：エンジン、モデル、チャット、ローカル API。',
      lead: '以下はすべてこの Mac 上で完結する。',
      items: [
        {title: 'エンジン', body: 'Splash、oMLX、MTPLX、MLX-Serve の 4 ランタイム。アプリ内でインストールと更新、ポートは自動割り当て。'},
        {title: 'API', body: 'OpenAI と Claude の 2 つのプロトコルが 127.0.0.1:9000 を共有。API キーは検証しない。'},
        {title: 'モデル', body: 'Hugging Face または ModelScope から検索・ダウンロード。GGUF は量子化を選択可能。1 部の重みを複数エンジンで共有できる。'},
        {title: 'チャット', body: 'ストリーミング、思考ブロック、画像入力、動画生成。履歴は手元に保存。'},
        {title: 'ギャラリー', body: '生成した画像と動画は自動的にギャラリーへ。ファイルはローカル ディレクトリに保存。'},
        {title: '概要とログ', body: 'プリフィルとデコード速度、コンテキストとメモリ使用量、リクエストごとの記録とエンジンログ。'},
      ],
    },
    engines: {
      eyebrow: 'エンジン',
      title: '4 つのランタイム',
      lead: 'ポートはエンジンごとに分割。ゲートウェイは 9000 固定で、エンジンを切り替えてもアドレスは変わらない。',
      gateway: 'ローカルゲートウェイ',
      rows: [
        '単一モデルの GGUF ランタイム。DFlash2 ドラフトヘッドとビジョンに対応。',
        '汎用 MLX エンジン。複数モデルのホット切り替え。',
        'Qwen MTP 投机 decoding 专用的单模型ランタイム。',
        'ネイティブ MLX / GGUF エンジン。画像と音声モデルに対応。',
      ],
      hot: 'ホット切替',
      restart: '再起動',
    },
    screens: {
      eyebrow: '画面',
      title: '3 つのページ',
      lead: 'スクリーンショットはアプリのコードからレンダリングしており、実行中と同一。',
      labels: ['チャット', '概要', '設定'],
      captions: [
        'ストリーミング、思考ブロック、Markdown、コードブロック。入力カードは画像と動画モードに対応。',
        'プリフィルとデコード速度、コンテキストとメモリ使用量、アクティブなリクエストと直近の記録。',
        'エンジン、モデル、ギャラリー、ログ、一般設定はすべて設定ページ内のセクション。',
      ],
      altPrefix: 'flashCat 画面：',
    },
    api: {
      eyebrow: 'API',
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
      product: '製品',
      resources: 'リソース',
      links: {features: '機能', engines: 'エンジン', screens: '画面', download: 'ダウンロード'},
      releases: '更新履歴',
      issues: '問題報告',
      local: 'モデル、会話、重みはすべて手元に残る。',
      noTracking: '本サイトは完全な静的ページで、アクセスデータを収集しない。',
    },
  },
};