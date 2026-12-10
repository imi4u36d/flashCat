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
  stats: {value: string; label: string}[];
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
      title: 'flashCat — Mac 上的本地 AI 控制台 · flashXLab',
      description:
        '四个引擎、一个窗口、一个地址。装引擎、下模型、聊天，模型和数据都留在这台 Mac 上。',
      ogTitle: 'flashCat — Mac 上的本地 AI 控制台',
      ogDescription: '四个引擎、一个窗口、一个地址，全部本地运行。',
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
      title: ['Mac 上的', '本地 AI 控制台'],
      lead: '四个引擎、一个窗口、一个地址，全部在这台 Mac 上。',
      download: '下载 flashCat',
      github: 'GitHub',
      note: '免费 · 无需账号 · 离线可用',
      caption: '真实运行中的 flashCat',
      imageAlt: 'flashCat 控制台界面',
    },
    stats: [
      {value: '4', label: '推理引擎'},
      {value: '1', label: '统一地址'},
      {value: '2', label: 'API 协议'},
      {value: '0', label: '云端依赖'},
    ],
    highlights: {
      eyebrow: '功能',
      title: '少一点配置，多一点使用。',
      lead: '常用路径都已就绪，参数不用记。',
      items: [
        {title: '四个引擎', body: '本地推理引擎平级共存，按任务切换。'},
        {title: '一个地址', body: '所有引擎走 127.0.0.1:9000，客户端只配一次。'},
        {
          title: '模型即用',
          body: '每个档位标好体积与内存，也能直接搜 Hugging Face。',
        },
        {
          title: '内置对话',
          body: '流式输出、思考块、文件附件与 ⌘V 截图；历史只留在本机。',
        },
      ],
    },
    engines: {
      eyebrow: '引擎',
      title: '各干各的活，随时换。',
      lead: '端口按引擎分段，网关固定 9000；换引擎不用改地址。',
      gateway: '4 个本地引擎',
      rows: [
        '单模型，最省事。',
        '多模型常驻，换模型不停进程。',
        '长上下文与多 token 预测。',
        '通用 MLX / GGUF，支持工具调用。',
      ],
      hot: '热切换',
      restart: '重启',
    },
    screens: {
      eyebrow: '界面',
      title: '该在的位置，都在。',
      lead: '截图全部来自运行中的应用，没有一张是设计稿。',
      labels: ['对话', '模型', '设置'],
      captions: [
        '流式输出、思考块与 Markdown；附件、编辑重发、分支与排队都在输入卡里。',
        '每个引擎一份模型库，可换源、选量化，体积与内存下限写在卡片上。',
        '外观、主题色、模型来源与接口，改完即生效。',
      ],
      altPrefix: 'flashCat 界面：',
    },
    api: {
      eyebrow: '接口',
      title: '一个地址，两种协议。',
      lead: '任何 OpenAI 或 Claude 客户端，填上就能用；Key 随便填。',
      baseLabel: 'Base URL',
      endpoints: [
        {method: 'POST', path: '/v1/chat/completions', label: 'OpenAI'},
        {method: 'POST', path: '/v1/messages', label: 'Claude'},
        {method: 'GET', path: '/v1/models', label: '模型列表'},
      ],
      clientsLabel: '已验证',
      clients: ['Cursor', 'Zed', 'Continue', 'Claude Code', 'Open WebUI', 'Cherry Studio'],
      sampleBar: 'curl',
      sampleNote: '流式、用量与错误都按原协议返回。',
    },
    download: {
      title: '在自己的 Mac 上跑模型。',
      lead: '免费，无账号，无额度。装好就能聊。',
      primary: '下载 .dmg',
      secondary: '全部版本',
      req: 'Apple Silicon（M1 起） · macOS 26+ · 约 8 MB',
      note: '应用尚未公证：首次打开若被拦截，请右键 flashCat → 打开。',
    },
    footer: {
      product: '产品',
      resources: '资源',
      links: {features: '功能', engines: '引擎', screens: '界面', download: '下载'},
      releases: '更新日志',
      issues: '问题反馈',
      local: '模型、对话与权重都留在本机。',
      noTracking: '本站不收集访问数据。',
    },
  },

  en: {
    meta: {
      title: 'flashCat — The local AI console for Mac · flashXLab',
      description:
        'Four engines, one window, one endpoint. Install engines, download models, chat — all on your Mac.',
      ogTitle: 'flashCat — The local AI console for Mac',
      ogDescription: 'Four engines, one window, one endpoint. All local.',
    },
    ui: {
      copy: 'Copy',
      copied: 'Copied',
      theme: 'Toggle theme',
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
      title: ['The local AI console', 'for your Mac.'],
      lead: 'Four engines, one window, one endpoint. Everything runs on your Mac.',
      download: 'Download flashCat',
      github: 'GitHub',
      note: 'Free · No account · Works offline',
      caption: 'The real app, running locally',
      imageAlt: 'The flashCat console',
    },
    stats: [
      {value: '4', label: 'Engines'},
      {value: '1', label: 'Endpoint'},
      {value: '2', label: 'Protocols'},
      {value: '0', label: 'Cloud'},
    ],
    highlights: {
      eyebrow: 'Features',
      title: 'Less setup. More use.',
      lead: 'The common paths are ready. No flags to memorise.',
      items: [
        {title: 'Four engines', body: 'Local inference engines side by side. Pick one per task.'},
        {title: 'One endpoint', body: 'Everything behind 127.0.0.1:9000. Configure a client once.'},
        {
          title: 'Models made easy',
          body: 'Curated tiers with quants and memory checks, plus Hugging Face search.',
        },
        {
          title: 'Built-in chat',
          body: 'Streaming, thinking, file attachments and ⌘V screenshots. History stays local.',
        },
      ],
    },
    engines: {
      eyebrow: 'Engines',
      title: 'Each does its thing. Switch anytime.',
      lead: 'Ports follow each engine. The gateway stays at 9000, so clients never change.',
      gateway: '4 local engines',
      rows: [
        'One model. The simplest start.',
        'Many models resident. Swap without restarting.',
        'Long context and multi-token prediction.',
        'Universal MLX / GGUF with tool calls.',
      ],
      hot: 'Hot swap',
      restart: 'Restart',
    },
    screens: {
      eyebrow: 'Screens',
      title: 'Everything where it belongs.',
      lead: 'Three screenshots from the running app — not a mockup.',
      labels: ['Chat', 'Models', 'Settings'],
      captions: [
        'Streaming, thinking blocks and Markdown, plus attachments, edit-and-resend, branching and queued messages.',
        'One library per engine with mirror switching, quant selection, size and memory floor on each card.',
        'Appearance, accent color, model sources and API ports. Changes apply instantly.',
      ],
      altPrefix: 'flashCat screen: ',
    },
    api: {
      eyebrow: 'API',
      title: 'One endpoint. Two protocols.',
      lead: 'Point any OpenAI or Claude client at it. Any API key works.',
      baseLabel: 'Base URL',
      endpoints: [
        {method: 'POST', path: '/v1/chat/completions', label: 'OpenAI'},
        {method: 'POST', path: '/v1/messages', label: 'Claude'},
        {method: 'GET', path: '/v1/models', label: 'Models'},
      ],
      clientsLabel: 'Tested with',
      clients: ['Cursor', 'Zed', 'Continue', 'Claude Code', 'Open WebUI', 'Cherry Studio'],
      sampleBar: 'curl',
      sampleNote: 'Streaming, usage and errors follow the original protocol.',
    },
    download: {
      title: 'Run models on your own Mac.',
      lead: 'Free. No account, no quota. Install, then chat.',
      primary: 'Download .dmg',
      secondary: 'All releases',
      req: 'Apple Silicon (M1+) · macOS 26+ · about 8 MB',
      note: 'Not notarized yet: if macOS blocks it, right-click flashCat → Open.',
    },
    footer: {
      product: 'Product',
      resources: 'Resources',
      links: {features: 'Features', engines: 'Engines', screens: 'Screens', download: 'Download'},
      releases: 'Release notes',
      issues: 'Issues',
      local: 'Local first: models, chats and weights stay on your Mac.',
      noTracking: 'No analytics.',
    },
  },

  ja: {
    meta: {
      title: 'flashCat — Mac のためのローカル AI コンソール · flashXLab',
      description:
        '4 つのエンジン、ひとつのウィンドウ、ひとつの URL。エンジンを入れ、モデルを落とし、話す。すべて Mac の中で。',
      ogTitle: 'flashCat — Mac のためのローカル AI コンソール',
      ogDescription: '4 エンジン、1 ウィンドウ、1 エンドポイント。すべてローカル。',
    },
    ui: {
      copy: 'コピー',
      copied: 'コピー済み',
      theme: 'テーマを切り替え',
      language: '言語',
      nav: 'ページ内ナビゲーション',
    },
    nav: {
      features: '機能',
      engines: 'エンジン',
      screens: '画面',
      api: 'API',
      download: 'ダウンロード',
    },
    hero: {
      title: ['Mac の', 'ローカル AI コンソール'],
      lead: '4 つのエンジン、ひとつのウィンドウ、ひとつの URL。すべて Mac の中で完結。',
      download: 'flashCat をダウンロード',
      github: 'GitHub',
      note: '無料 · アカウント不要 · オフラインで動作',
      caption: '実際に動いている flashCat',
      imageAlt: 'flashCat コンソールの画面',
    },
    stats: [
      {value: '4', label: 'エンジン'},
      {value: '1', label: 'エンドポイント'},
      {value: '2', label: 'プロトコル'},
      {value: '0', label: 'クラウド'},
    ],
    highlights: {
      eyebrow: '機能',
      title: '設定は少なく、使う時間は長く。',
      lead: 'よく使う道は用意済み。引数を覚える必要はありません。',
      items: [
        {title: '4 つのエンジン', body: 'ローカルエンジンが並列に共存。用途で選べます。'},
        {title: 'ひとつの URL', body: 'すべて 127.0.0.1:9000 の裏側。設定は一度だけ。'},
        {
          title: 'モデル選び',
          body: '量子化とメモリを調整済み。Hugging Face からも選べます。',
        },
        {
          title: 'チャット内蔵',
          body: 'ストリーミング、思考、ファイル添付、⌘V のスクリーンショット。履歴はローカルに。',
        },
      ],
    },
    engines: {
      eyebrow: 'エンジン',
      title: 'それぞれの得意分野を、いつでも。',
      lead: 'ポートはエンジンごと。ゲートウェイは 9000 のままなので、設定は変わりません。',
      gateway: '4 つのローカルエンジン',
      rows: [
        '単一モデル。いちばん簡単。',
        '複数モデルを常駐。再起動なしで切替。',
        '長いコンテキストとマルチトークン予測。',
        'MLX / GGUF 汎用。ツール呼び出しに対応。',
      ],
      hot: 'ホットスワップ',
      restart: '再起動',
    },
    screens: {
      eyebrow: '画面',
      title: 'あるべき場所に、すべて。',
      lead: '3 枚とも、実行中のアプリから。素材写真はありません。',
      labels: ['チャット', 'モデル', '設定'],
      captions: [
        'ストリーミング、思考ブロック、Markdown に加えて、添付、編集して再送、分岐、送信待ち。',
        'エンジンごとのモデルライブラリ。ミラー切替、量子化の選択、サイズと必要メモリを表示。',
        '外観、テーマカラー、モデルソース、API ポート。変更はすぐ反映。',
      ],
      altPrefix: 'flashCat 画面：',
    },
    api: {
      eyebrow: 'API',
      title: 'ひとつの URL、2 つのプロトコル。',
      lead: 'OpenAI / Claude のクライアントに設定するだけ。API キーは何でも構いません。',
      baseLabel: 'Base URL',
      endpoints: [
        {method: 'POST', path: '/v1/chat/completions', label: 'OpenAI'},
        {method: 'POST', path: '/v1/messages', label: 'Claude'},
        {method: 'GET', path: '/v1/models', label: 'モデル一覧'},
      ],
      clientsLabel: '動作確認',
      clients: ['Cursor', 'Zed', 'Continue', 'Claude Code', 'Open WebUI', 'Cherry Studio'],
      sampleBar: 'curl',
      sampleNote: 'ストリーミング、使用量、エラーは元のプロトコルどおり。',
    },
    download: {
      title: '自分の Mac でモデルを動かす。',
      lead: '無料。アカウントも利用枠もなし。入れてすぐ話せます。',
      primary: '.dmg をダウンロード',
      secondary: 'すべてのバージョン',
      req: 'Apple Silicon（M1 以降） · macOS 26+ · 約 8 MB',
      note: '未公証のため、初回起動時にブロックされたら flashCat を右クリック →「開く」。',
    },
    footer: {
      product: '製品',
      resources: 'リソース',
      links: {features: '機能', engines: 'エンジン', screens: '画面', download: 'ダウンロード'},
      releases: 'リリースノート',
      issues: '不具合報告',
      local: 'ローカル優先：モデル、会話、重みは Mac の中に。',
      noTracking: 'アクセス解析はありません。',
    },
  },
};
