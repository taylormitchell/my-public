// Safari runs this in the shared page (NSExtensionJavaScriptPreprocessingFile); the share extension reads what it returns as the page's metadata (LNK-12).
var ExtensionPreprocessingJS = {
  run: function (args) {
    function meta(names) {
      for (var i = 0; i < names.length; i++) {
        var element = document.querySelector('meta[name="' + names[i] + '"], meta[property="' + names[i] + '"]');
        var content = element && element.getAttribute("content");
        if (content && content.trim()) return content.trim();
      }
      return "";
    }
    function absolute(href) {
      try { return href ? new URL(href, location.href).href : ""; } catch (e) { return ""; }
    }
    function name(value) {
      if (!value) return "";
      if (typeof value === "string") return value;
      if (Array.isArray(value)) return value.map(name).filter(Boolean).join(", ");
      return value.name || "";
    }
    var linked = { author: "", published: "" };
    var scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length; i++) {
      try {
        var data = JSON.parse(scripts[i].textContent);
        var nodes = [].concat(data, data && data["@graph"] || []);
        for (var j = 0; j < nodes.length; j++) {
          var node = nodes[j];
          if (!node || typeof node !== "object") continue;
          linked.author = linked.author || name(node.author);
          linked.published = linked.published || node.datePublished || "";
        }
      } catch (e) {}
    }
    var canonical = document.querySelector('link[rel="canonical"]');
    args.completionFunction({
      url: location.href,
      title: document.title || meta(["og:title", "twitter:title"]),
      description: meta(["description", "og:description", "twitter:description"]),
      selection: String(window.getSelection ? window.getSelection() : ""),
      canonical: canonical ? canonical.href : "",
      author: meta(["author", "article:author", "twitter:creator"]) || linked.author,
      published: meta(["article:published_time", "datePublished", "date"]) || linked.published,
      image: absolute(meta(["og:image", "twitter:image"]))
    });
  },
  finalize: function () {}
};
