(() => {
  "use strict";

  window.EXCALIDRAW_ASSET_PATH = new URL(
    "./assets/",
    window.location.href
  ).href;

  window.EXCALIDRAW_EXPORT_SOURCE =
    window.location.origin + window.location.pathname;

  /*
   * ページの外へ出るリンクかどうか（Issue #526 FC-04）。
   * - HTTP(S)・Blobは、異なるオリジンなら外部とみなす（編集用ファイルの保存や庁内アプリの連携は同じオリジン）。
   * - mailto: や tel:、javascript: など、それ以外のスキームはすべて外部とみなす。
   * - 例外は、移動先を持たない about: と、download属性を持つリンク（ダウンロード）の data: だけ。
   */
  const isExternal = (url, { download = false } = {}) => {
    try {
      const parsed = new URL(
        String(url),
        window.location.href
      );

      if (/^https?:$/.test(parsed.protocol) || parsed.protocol === "blob:") {
        return parsed.origin !== window.location.origin;
      }

      if (parsed.protocol === "about:" || (download && parsed.protocol === "data:")) {
        return false;
      }

      return true;
    } catch {
      return false;
    }
  };

  const notifyExternalBlocked = () => {
    window.dispatchEvent(
      new CustomEvent("oyakudachi:external-blocked")
    );
  };

  // 同梱フォントの画像出力などに必要な読込みだけを許可する。
  // GitHub Pagesでも、外部画像の取得やライブラリ投稿を送信前に止める。
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    try {
      const isRequest = input instanceof Request;
      const url = new URL(isRequest ? input.url : String(input), window.location.href);
      const method = String(init?.method || (isRequest ? input.method : "GET")).toUpperCase();
      const localHttp = /^https?:$/.test(url.protocol) && url.origin === window.location.origin;
      const localData = url.protocol === "data:" ||
        (url.protocol === "blob:" && url.origin === window.location.origin);
      if (!(["GET", "HEAD"].includes(method) && (localHttp || localData))) {
        notifyExternalBlocked();
        return Promise.reject(new TypeError("このアプリでは外部通信・データ送信を使用できません。"));
      }
      // 同一オリジンURLから外部へのHTTPリダイレクトも追わない。
      return originalFetch(input, { ...init, redirect: "error" });
    } catch (error) {
      return Promise.reject(error);
    }
  };

  /*
   * 通常のクリック（Ctrl・Shift付き、キーボードのEnterを含む）に加えて、
   * 中クリック（auxclick）とタブへのドラッグも止める。
   * 右クリックのメニューは「リンク先をコピー」等も消えるため一律には止めず、
   * 図形に設定したリンクは、下のとおりリンクとして表示しないことで防ぐ。
   */
  const UNLINKED = "data-appbox-external-link";
  const blockExternalLink = (event) => {
    const target =
      event.target instanceof Element
        ? event.target
        : event.target?.parentElement;

    const anchor = target?.closest?.(`a[href], a[${UNLINKED}]`);
    if (!anchor) {
      return;
    }

    const href = anchor.getAttribute("href");

    // 文字表示にした外部リンクも、クリックされたら遮断したことを通知する。
    if (anchor.hasAttribute?.(UNLINKED) ||
        (href && isExternal(href, { download: anchor.hasAttribute?.("download") === true }))) {
      event.preventDefault();
      event.stopPropagation();
      notifyExternalBlocked();
    }
  };

  for (const type of ["click", "auxclick", "dragstart"]) {
    document.addEventListener(type, blockExternalLink, true);
  }

  /*
   * hrefが残ると、右クリックのメニューやブラウザ標準の操作で開けてしまう。
   * 次のリンクはhrefを外し、文字として表示する（Issue #526 FC-04）。
   * 表示の更新でhrefが付け直された場合も、そのたびに外す。
   * - 図形に設定したリンク（Excalidrawが選択時に表示する。通常のクリックはonLinkOpenで止める）
   * - 外部を指すリンク（Mermaidの画面の説明にある公式サイトへのリンクなど）
   */
  const DIAGRAM_LINK = ".excalidraw-hyperlinkContainer-link";
  const unlinkDiagramLinks = (root) => {
    const anchors = [];
    if (root?.matches?.("a[href]")) anchors.push(root);
    if (root?.querySelectorAll) anchors.push(...root.querySelectorAll("a[href]"));
    for (const anchor of anchors) {
      const href = anchor.getAttribute("href");
      if (href == null) continue;
      // 図形のリンクは、通常のクリックをonLinkOpenが通知するので、印は付けない。
      if (anchor.matches?.(DIAGRAM_LINK)) {
        anchor.removeAttribute("href");
      } else if (isExternal(href, { download: anchor.hasAttribute("download") })) {
        anchor.setAttribute(UNLINKED, "");
        anchor.removeAttribute("href");
      } else if (anchor.hasAttribute(UNLINKED)) {
        // 同じ要素が後から同じサイト内のリンクに変わったら、前の印を外して通常どおり開けるようにする。
        anchor.removeAttribute(UNLINKED);
      }
    }
  };

  if (typeof MutationObserver === "function") {
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          unlinkDiagramLinks(record.target);
        } else {
          record.addedNodes.forEach(unlinkDiagramLinks);
        }
      }
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["href"]
    });
  }

  const originalOpen = window.open.bind(window);

  window.open = (url, ...args) => {
    const targetUrl = url == null ? "" : String(url);

    if (targetUrl && isExternal(targetUrl)) {
      notifyExternalBlocked();
      return null;
    }

    return originalOpen(url, ...args);
  };

  window.addEventListener(
    "oyakudachi:external-blocked",
    () => {
      const message =
        "このアプリでは外部サイトへのリンク・通信やデータ送信を利用できません。";

      if (typeof window.oyakudachiShowNotice === "function") {
        window.oyakudachiShowNotice(message, 3000);
        return;
      }

      const notice = document.querySelector(".notice");
      if (!notice) {
        return;
      }

      notice.textContent = message;
      notice.classList.add("show");
    }
  );
})();
