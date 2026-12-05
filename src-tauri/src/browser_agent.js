// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

// Injected into the in-app browser page for every operation. It exposes just
// enough of a DOM agent for the model to read a page, click, type and scroll:
// no framework, no network, and every result is a JSON string so the native
// side can hand it to serde untouched.
function (op, arg) {
  "use strict";
  arg = arg || {};
  var W = window;
  var S = W.__flashcatBrowser;
  if (!S || S.url !== location.href) {
    S = W.__flashcatBrowser = {
      seq: 0,
      refs: new Map(),
      url: location.href,
    };
  }

  var SELECTOR = [
    "a[href]",
    "button",
    "input:not([type=hidden])",
    "textarea",
    "select",
    "summary",
    "[role=button]",
    "[role=link]",
    "[role=textbox]",
    "[role=searchbox]",
    "[role=combobox]",
    "[role=checkbox]",
    "[role=radio]",
    "[role=switch]",
    "[role=tab]",
    "[role=menuitem]",
    "[role=option]",
    "[contenteditable='']",
    "[contenteditable=true]",
    "[onclick]",
  ].join(",");

  function cut(text, size) {
    return String(text == null ? "" : text)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, size || 120);
  }

  function textOf(el) {
    if (!el) return "";
    return cut(el.innerText || el.textContent || "");
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    try {
      if (el.checkVisibility) {
        return el.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
        });
      }
    } catch (error) {
      /* older WebKit */
    }
    if (!el.getClientRects().length) return false;
    var style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none";
  }

  function roleOf(el) {
    var explicit = (el.getAttribute("role") || "").trim().toLowerCase();
    if (explicit) return explicit;
    var tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button") return "button";
    if (tag === "summary") return "button";
    if (tag === "textarea") return "textbox";
    if (tag === "select") return el.multiple ? "listbox" : "combobox";
    if (tag === "input") {
      var type = (el.getAttribute("type") || "text").toLowerCase();
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "range") return "slider";
      if (type === "search") return "searchbox";
      if (type === "submit" || type === "button" || type === "reset" || type === "image") {
        return "button";
      }
      return "textbox";
    }
    if (el.isContentEditable) return "textbox";
    return tag;
  }

  function nameOf(el) {
    var aria = el.getAttribute("aria-label");
    if (aria && aria.trim()) return cut(aria);
    var labelledby = el.getAttribute("aria-labelledby");
    if (labelledby) {
      var parts = labelledby.split(/\s+/).map(function (id) {
        var node = document.getElementById(id);
        return node ? node.innerText || node.textContent || "" : "";
      });
      var named = parts.join(" ").trim();
      if (named) return cut(named);
    }
    if (el.labels && el.labels.length) {
      var labels = Array.prototype.map
        .call(el.labels, function (label) {
          return label.innerText || label.textContent || "";
        })
        .join(" ")
        .trim();
      if (labels) return cut(labels);
    }
    var placeholder = el.getAttribute("placeholder");
    if (placeholder) return cut(placeholder);
    var alt = el.getAttribute("alt");
    if (alt) return cut(alt);
    var title = el.getAttribute("title");
    if (title) return cut(title);
    if (el.tagName === "INPUT" && /^(submit|button|reset)$/i.test(el.type || "")) {
      return cut(el.value);
    }
    return textOf(el);
  }

  function refFor(el) {
    var ref = el.getAttribute("data-fc-ref");
    if (!ref) {
      ref = "e" + ++S.seq;
      el.setAttribute("data-fc-ref", ref);
    }
    S.refs.set(ref, el);
    return ref;
  }

  function resolve(target) {
    target = target || {};
    var el = null;
    if (target.ref) {
      var ref = String(target.ref).replace(/^\[|\]$/g, "").trim();
      el = S.refs.get(ref) || document.querySelector('[data-fc-ref="' + cssEscape(ref) + '"]');
      if (el && !el.isConnected) el = null;
    }
    if (!el && target.selector) {
      try {
        el = document.querySelector(String(target.selector));
      } catch (error) {
        return { el: null, error: "无效的 selector：" + error.message };
      }
    }
    if (!el && target.text) {
      var want = cut(target.text, 200).toLowerCase();
      var candidates = Array.prototype.slice.call(document.querySelectorAll(SELECTOR));
      var exact = candidates.find(function (node) {
        return isVisible(node) && nameOf(node).toLowerCase() === want;
      });
      if (exact) {
        el = exact;
      } else {
        el = candidates.find(function (node) {
          return isVisible(node) && nameOf(node).toLowerCase().indexOf(want) >= 0;
        });
      }
    }
    if (!el) return { el: null, error: "没有找到对应元素。请先 browser.read 获取最新的 ref。" };
    if (!isVisible(el)) return { el: el, error: "元素当前不可见，可能需要先滚动或等待。" };
    return { el: el };
  }

  function cssEscape(value) {
    if (W.CSS && CSS.escape) return CSS.escape(value);
    return String(value).replace(/["\\]/g, "\\$&");
  }

  function describe(el) {
    var ref = el.getAttribute("data-fc-ref") || "";
    return {
      ref: ref,
      role: roleOf(el),
      name: nameOf(el),
      tag: el.tagName.toLowerCase(),
    };
  }

  function flash(el) {
    try {
      var rect = el.getBoundingClientRect();
      var box = document.createElement("div");
      box.setAttribute("data-flashcat-highlight", "");
      box.style.cssText =
        "position:fixed;left:" +
        Math.max(0, rect.left - 3) +
        "px;top:" +
        Math.max(0, rect.top - 3) +
        "px;width:" +
        Math.max(6, rect.width + 6) +
        "px;height:" +
        Math.max(6, rect.height + 6) +
        "px;border:2px solid #ff7a45;border-radius:8px;pointer-events:none;z-index:2147483647;box-shadow:0 0 0 3px rgba(255,122,69,.18);transition:opacity .45s ease .3s;opacity:.95";
      document.documentElement.appendChild(box);
      setTimeout(function () {
        box.style.opacity = "0";
      }, 320);
      setTimeout(function () {
        box.remove();
      }, 900);
    } catch (error) {
      /* decoration only */
    }
  }

  function valueOf(el) {
    if (el.isContentEditable) return cut(el.innerText || "");
    if ("value" in el) {
      if ((el.type || "").toLowerCase() === "password") {
        return el.value ? "••••••" : "";
      }
      return cut(el.value, 160);
    }
    return "";
  }

  // Browsing missions must not burn their budget on a login or captcha wall.
  // Detect the obvious ones (password field, verification dialog, dedicated
  // login page) so the mission can stop and ask the user to take over.
  function loginWall(visible, text) {
    var passwordField = visible.some(function (el) {
      return (
        el.tagName === "INPUT" &&
        String(el.type || "").toLowerCase() === "password"
      );
    });
    if (passwordField) return "页面有密码输入框";
    var dialogs = Array.prototype.slice.call(
      document.querySelectorAll(
        '[role="dialog"],[aria-modal="true"],[class*="login"],[class*="Login"],[class*="modal"],[class*="Modal"],[class*="sign"],[class*="Sign"],[class*="passport"],[class*="captcha"]',
      ),
    );
    for (var i = 0; i < dialogs.length; i++) {
      var dialog = dialogs[i];
      if (!isVisible(dialog)) continue;
      var rect = dialog.getBoundingClientRect();
      if (rect.width < 180 || rect.height < 120) continue;
      var dialogText = (dialog.innerText || "").slice(0, 2000);
      if (/登录|登陆|验证码|扫码|安全验证|人机验证/.test(dialogText)) {
        return "页面弹出了登录或验证窗口";
      }
    }
    var loginPage =
      /登录|登陆|sign in|log in/i.test(document.title || "") ||
      /login|passport|signin|sign_in|signup|captcha|verify/i.test(location.href);
    var wallText =
      /验证码|扫码登录|手机号登录|密码登录|安全验证|人机验证|请先登录|登录后/.test(
        text.slice(0, 4000),
      );
    if (loginPage && wallText) return "当前页面是登录或验证页";
    return "";
  }

  function bodyTextLength() {
    var body = document.body;
    if (!body) return 0;
    return (body.innerText || body.textContent || "").trim().length;
  }

  function snapshot(options) {
    options = options || {};
    var limit = Math.max(1, Math.min(300, options.limit || 120));
    var textLimit = Math.max(200, Math.min(40000, options.text || 6000));
    var root = null;
    if (options.selector) {
      try {
        root = document.querySelector(String(options.selector));
      } catch (error) {
        root = null;
      }
    }
    var candidates = Array.prototype.slice.call(document.querySelectorAll(SELECTOR));
    var seen = new Set();
    var visible = [];
    candidates.forEach(function (el) {
      if (seen.has(el) || !isVisible(el)) return;
      seen.add(el);
      visible.push(el);
    });
    var inView = visible.filter(function (el) {
      var rect = el.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < W.innerHeight && rect.right > 0 && rect.left < W.innerWidth;
    });
    var ordered = [];
    var marked = new Set();
    inView.concat(visible).forEach(function (el) {
      if (marked.has(el)) return;
      marked.add(el);
      ordered.push(el);
    });
    var elements = ordered.slice(0, limit).map(function (el) {
      var item = describe(el);
      if (!item.ref) {
        refFor(el);
        item.ref = el.getAttribute("data-fc-ref") || "";
      }
      item.value = valueOf(el);
      if (el.tagName === "A" && el.getAttribute("href")) {
        item.href = cut(el.getAttribute("href"), 220);
      }
      if ("checked" in el && (el.type === "checkbox" || el.type === "radio")) {
        item.checked = !!el.checked;
      }
      if (el.disabled) item.disabled = true;
      if (el.getAttribute("aria-expanded")) item.expanded = el.getAttribute("aria-expanded");
      return item;
    });

    var active = document.activeElement;
    var focus = null;
    if (active && active !== document.body && isVisible(active)) {
      focus = describe(active);
      if (!focus.ref) focus.ref = refFor(active);
    }
    var headings = Array.prototype.slice
      .call(document.querySelectorAll("h1,h2,h3"))
      .slice(0, 16)
      .map(textOf)
      .filter(Boolean);

    var bodyRoot = root || document.querySelector("main") || document.body;
    var text = bodyRoot ? bodyRoot.innerText || bodyRoot.textContent || "" : "";
    text = text
      .replace(/[ \t\u00a0]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, textLimit);

    var wall = loginWall(visible, text);
    return {
      url: location.href,
      title: document.title || "",
      ready: document.readyState,
      viewport: {
        width: W.innerWidth,
        height: W.innerHeight,
        scrollY: Math.round(W.scrollY),
        scrollHeight: Math.round(document.documentElement.scrollHeight || 0),
      },
      focus: focus,
      elements: elements,
      total: visible.length,
      truncated: visible.length > elements.length,
      headings: headings,
      text: text,
      textTruncated: !!bodyRoot && (bodyRoot.innerText || bodyRoot.textContent || "").trim().length > text.length,
      loginWall: wall,
      // A modal over a long article is readable; a page whose whole body is a
      // login form is a real wall that needs the user's session.
      loginBlocked: Boolean(wall) && bodyTextLength() < 1500,
    };
  }

  function check(options) {
    options = options || {};
    var found = false;
    if (options.selector) {
      try {
        var node = document.querySelector(String(options.selector));
        found = !!node && isVisible(node);
      } catch (error) {
        return { found: false, error: "无效的 selector" };
      }
    } else if (options.text) {
      var body = document.body ? document.body.innerText || "" : "";
      found = body.indexOf(String(options.text)) >= 0;
    } else {
      found = true;
    }
    return {
      found: found,
      url: location.href,
      title: document.title || "",
      ready: document.readyState,
    };
  }

  function click(target) {
    var resolved = resolve(target);
    if (!resolved.el) return { ok: false, error: resolved.error };
    var el = resolved.el;
    var info = describe(el);
    if (target.allowSubmit === false) {
      var tag = el.tagName.toLowerCase();
      var type = String(el.type || "").toLowerCase();
      var submits =
        type === "submit" ||
        type === "image" ||
        (tag === "button" && (!el.getAttribute("type") || type === "submit"));
      if (submits) {
        return {
          ok: false,
          error: "本次任务不允许提交表单。",
          target: info,
        };
      }
    }
    el.scrollIntoView({ block: "center", inline: "center" });
    flash(el);
    try {
      el.focus({ preventScroll: true });
    } catch (error) {
      /* not focusable */
    }
    try {
      if (el.tagName === "SELECT") {
        el.click();
      } else {
        el.click();
      }
    } catch (error) {
      return { ok: false, error: "点击失败：" + error.message, target: info };
    }
    return { ok: true, target: info, url: location.href, title: document.title || "" };
  }

  function type(target, options) {
    options = options || {};
    // `text` is the content to type, never an element matcher.
    var resolved = resolve({ ref: target.ref, selector: target.selector });
    if (!resolved.el) return { ok: false, error: resolved.error };
    var el = resolved.el;
    var info = describe(el);
    var text = String(options.text == null ? "" : options.text);
    // A mission runs without a human in the loop; credentials are handed over
    // explicitly by typing them into the page, never by the model.
    if ((el.type || "").toLowerCase() === "password" && !options.allowPassword) {
      return { ok: false, error: "密码输入需要用户本人操作。", target: info };
    }
    el.scrollIntoView({ block: "center", inline: "center" });
    flash(el);
    try {
      el.focus({ preventScroll: true });
    } catch (error) {
      /* not focusable */
    }
    if (el.isContentEditable) {
      if (!options.append) {
        var selection = W.getSelection();
        selection.selectAllChildren(el);
        selection.deleteFromDocument();
      }
      document.execCommand("insertText", false, text);
    } else if (el.tagName === "SELECT") {
      var wanted = text.trim().toLowerCase();
      var option = Array.prototype.slice.call(el.options).find(function (item) {
        return (
          String(item.value).toLowerCase() === wanted ||
          String(item.text || "").trim().toLowerCase() === wanted
        );
      });
      if (!option) return { ok: false, error: "下拉框里没有这个选项。", target: info };
      el.value = option.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      var proto =
        el.tagName === "TEXTAREA" ? W.HTMLTextAreaElement.prototype : W.HTMLInputElement.prototype;
      var setter = Object.getOwnPropertyDescriptor(proto, "value");
      var next = (options.append ? el.value || "" : "") + text;
      if (setter && setter.set) {
        setter.set.call(el, next);
      } else {
        el.value = next;
      }
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: false,
          inputType: "insertText",
          data: text,
        }),
      );
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    var submitted = false;
    if (options.submit) {
      var form = el.form || (el.closest ? el.closest("form") : null);
      try {
        if (form && form.requestSubmit) {
          form.requestSubmit();
          submitted = true;
        }
      } catch (error) {
        /* fall through to Enter */
      }
      if (!submitted) {
        pressKey({ key: "Enter" }, el);
      }
    }
    return {
      ok: true,
      target: info,
      value: valueOf(el),
      submitted: submitted,
      url: location.href,
      title: document.title || "",
    };
  }

  function keyParts(spec) {
    var parts = String(spec || "Enter")
      .split("+")
      .map(function (piece) {
        return piece.trim();
      })
      .filter(Boolean);
    var key = parts.pop() || "Enter";
    var mods = { meta: false, ctrl: false, alt: false, shift: false };
    parts.forEach(function (part) {
      var lower = part.toLowerCase();
      if (lower === "cmd" || lower === "meta" || lower === "command") mods.meta = true;
      else if (lower === "ctrl" || lower === "control") mods.ctrl = true;
      else if (lower === "alt" || lower === "option") mods.alt = true;
      else if (lower === "shift") mods.shift = true;
    });
    var known = {
      enter: { key: "Enter", code: "Enter", keyCode: 13 },
      escape: { key: "Escape", code: "Escape", keyCode: 27, name: "Escape" },
      esc: { key: "Escape", code: "Escape", keyCode: 27 },
      tab: { key: "Tab", code: "Tab", keyCode: 9 },
      space: { key: " ", code: "Space", keyCode: 32 },
      backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
      delete: { key: "Delete", code: "Delete", keyCode: 46 },
      arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
      arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
      arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
      arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
      home: { key: "Home", code: "Home", keyCode: 36 },
      end: { key: "End", code: "End", keyCode: 35 },
      pageup: { key: "PageUp", code: "PageUp", keyCode: 33 },
      pagedown: { key: "PageDown", code: "PageDown", keyCode: 34 },
    };
    var lower = key.toLowerCase();
    var base = known[lower] || {
      key: key,
      code: /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : key,
      keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
    };
    return {
      key: base.key,
      code: base.code,
      keyCode: base.keyCode,
      meta: mods.meta,
      ctrl: mods.ctrl,
      alt: mods.alt,
      shift: mods.shift,
    };
  }

  function pressKey(spec, targetEl) {
    var parts = keyParts(typeof spec === "string" ? spec : spec && spec.key);
    var el = targetEl || document.activeElement || document.body;
    if (!el || el === document.documentElement) el = document.body || document.documentElement;
    var init = {
      key: parts.key,
      code: parts.code,
      keyCode: parts.keyCode,
      which: parts.keyCode,
      bubbles: true,
      cancelable: true,
      composed: true,
      metaKey: parts.meta,
      ctrlKey: parts.ctrl,
      altKey: parts.alt,
      shiftKey: parts.shift,
    };
    var down = new KeyboardEvent("keydown", init);
    var canceled = !el.dispatchEvent(down);
    if (parts.key === "Enter" || parts.key.length === 1) {
      el.dispatchEvent(new KeyboardEvent("keypress", init));
    }
    el.dispatchEvent(new KeyboardEvent("keyup", init));
    var submitted = false;
    if (parts.key === "Enter" && !canceled) {
      var input = el.closest ? el.closest("input,textarea") : null;
      var form = (input && input.form) || (el.closest ? el.closest("form") : null);
      if (form && form.requestSubmit) {
        try {
          form.requestSubmit();
          submitted = true;
        } catch (error) {
          /* no default submitter */
        }
      }
    }
    if (parts.key === "Tab") {
      focusNextEl(parts.shift ? -1 : 1);
    }
    return { ok: true, key: parts.key, submitted: submitted };
  }

  function focusNextEl(direction) {
    var nodes = Array.prototype.slice
      .call(
        document.querySelectorAll(
          "a[href],button,input:not([type=hidden]),textarea,select,[tabindex]:not([tabindex='-1'])",
        ),
      )
      .filter(function (node) {
        return isVisible(node) && !node.disabled;
      });
    if (!nodes.length) return;
    var index = nodes.indexOf(document.activeElement);
    var next = index < 0 ? 0 : (index + direction + nodes.length) % nodes.length;
    try {
      nodes[next].focus({ preventScroll: false });
      nodes[next].scrollIntoView({ block: "center", inline: "center" });
    } catch (error) {
      /* ignore */
    }
  }

  function scrollContainer(from) {
    var node = from;
    while (node && node !== document.body && node !== document.documentElement) {
      var style = getComputedStyle(node);
      if (
        /(auto|scroll|overlay)/.test(style.overflowY) &&
        node.scrollHeight > node.clientHeight + 8
      ) {
        return node;
      }
      node = node.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function scroll(options) {
    options = options || {};
    var container = null;
    if (options.ref || options.selector || options.text) {
      var resolved = resolve(options);
      if (!resolved.el) return { ok: false, error: resolved.error };
      container = scrollContainer(resolved.el);
      resolved.el.scrollIntoView({ block: "center", inline: "nearest" });
    } else {
      var api = document.elementFromPoint ? document.elementFromPoint(W.innerWidth / 2, W.innerHeight / 2) : null;
      container = scrollContainer(api);
    }
    if (!container) container = document.scrollingElement || document.documentElement;
    var page = Math.max(240, Math.round(W.innerHeight * 0.82));
    var amount = Number(options.amount) || page;
    var direction = String(options.direction || "down").toLowerCase();
    if (direction === "top") {
      container.scrollTo({ top: 0, behavior: "auto" });
    } else if (direction === "bottom") {
      container.scrollTo({ top: container.scrollHeight, behavior: "auto" });
    } else {
      var sign = direction === "up" ? -1 : 1;
      container.scrollBy({ top: sign * amount, left: 0, behavior: "auto" });
    }
    return {
      ok: true,
      scrollY: Math.round(container.scrollTop || W.scrollY),
      scrollHeight: Math.round(container.scrollHeight || 0),
      viewportHeight: Math.round(W.innerHeight),
    };
  }

  function describeTarget(options) {
    var resolved = resolve(options);
    if (!resolved.el) return { ok: false, error: resolved.error };
    return { ok: true, target: describe(resolved.el) };
  }

  function absolute(src) {
    if (!src) return "";
    try {
      return new URL(src, location.href).href;
    } catch (error) {
      return "";
    }
  }

  function media(options) {
    options = options || {};
    var limit = Math.max(1, Math.min(60, options.limit || 40));
    var images = [];
    var videos = [];
    var seen = new Set();
    Array.prototype.slice.call(document.images).forEach(function (img) {
      var lazy = img.getAttribute("data-src") || img.getAttribute("data-original") || "";
      var url = absolute(img.currentSrc || img.src || lazy);
      if (!url || seen.has(url) || !/^https?:/i.test(url)) return;
      // Tracking pixels and 1x1 spacers are not worth saving. Lazy images have
      // no natural size yet, so only filter when the browser knows it.
      if (
        img.naturalWidth &&
        img.naturalHeight &&
        (img.naturalWidth < 32 || img.naturalHeight < 32)
      ) {
        return;
      }
      seen.add(url);
      images.push({
        src: url,
        alt: cut(img.alt || "", 160),
        title: cut(img.title || "", 160),
        width: img.naturalWidth,
        height: img.naturalHeight,
        visible: isVisible(img),
      });
    });
    var og = document.querySelector('meta[property="og:image"]');
    if (og && og.content) {
      var ogUrl = absolute(og.content);
      if (ogUrl && /^https?:/i.test(ogUrl) && !seen.has(ogUrl)) {
        seen.add(ogUrl);
        images.unshift({
          src: ogUrl,
          alt: cut(document.title || "", 160),
          title: "og:image",
          width: 0,
          height: 0,
          visible: false,
        });
      }
    }
    Array.prototype.slice.call(document.querySelectorAll("video")).forEach(function (video) {
      var source = video.currentSrc || video.src || "";
      if (!source && video.querySelector) {
        var node = video.querySelector("source");
        source = node ? node.src : "";
      }
      var url = absolute(source);
      if (!url || seen.has(url)) return;
      seen.add(url);
      videos.push({
        src: url,
        poster: absolute(video.poster || ""),
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
        duration: Math.round(video.duration || 0),
        downloadable: /^https?:/i.test(url) && !/^blob:/i.test(url),
      });
    });
    return {
      images: images.slice(0, limit),
      videos: videos.slice(0, Math.max(1, Math.floor(limit / 2))),
      totalImages: images.length,
      totalVideos: videos.length,
    };
  }

  function meta() {
    return {
      url: location.href,
      title: document.title || "",
      ready: document.readyState,
    };
  }

  var result;
  switch (op) {
    case "snapshot":
      result = snapshot(arg);
      break;
    case "check":
      result = check(arg);
      break;
    case "describe":
      result = describeTarget(arg);
      break;
    case "click":
      result = click(arg);
      break;
    case "type":
      result = type(arg, arg);
      break;
    case "press":
      result = pressKey(arg.key || "Enter");
      break;
    case "scroll":
      result = scroll(arg);
      break;
    case "media":
      result = media(arg);
      break;
    case "meta":
      result = meta();
      break;
    default:
      result = { ok: false, error: "未知操作：" + op };
  }
  return JSON.stringify(result);
}
