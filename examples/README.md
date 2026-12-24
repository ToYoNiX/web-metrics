# Adding web-metrics to a site

You need your own Worker first: see [Deploy](../README.md#deploy). Then follow these steps.
[`index.html`](index.html) is a complete example page.

## 1. Allow your site

The Worker ignores sites it doesn't know. Add your site's address to `ALLOWED_ORIGINS` in
`wrangler.jsonc`, separated by commas if there are several, then run `npx wrangler deploy`:

```jsonc
"ALLOWED_ORIGINS": "https://example.com, https://www.example.com",
```

Use only `https://` and the domain, without a path or a slash at the end. For
`https://name.github.io/blog/`, that's `https://name.github.io`.

## 2. Add the script to every page

Put this in the `<head>`, with your Worker's address:

```html
<script async src="https://web-metrics.example.workers.dev/w.js"></script>
```

That's all you need to count views. Don't add `type="module"`: the script wouldn't run.

In a **Next.js** App Router site, add it once, in `app/layout.tsx`:

```tsx
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <script async src="https://web-metrics.example.workers.dev/w.js" />
        {children}
      </body>
    </html>
  );
}
```

In other single-page apps, add the HTML version to the main `index.html`. Moving between pages is counted
without any extra code, as long as the path changes. Changes after `#` or `?` don't count as a new page.

## 3. Count clicks (optional)

Give a link or button a name with `data-metric`:

```html
<a href="/cv.pdf" data-metric="cv">Download CV</a>
<button type="button" data-metric="subscribe">Subscribe</button>
```

A name can have up to 32 lowercase letters, digits and dashes. Clicks with any other name aren't saved.
Elements with the same name are counted together.

## 4. See which link people used (optional)

The dashboard's "Came from" list shows the site a visitor was on before. Links in a PDF, an email or an app
usually don't say where they are, so those visits appear as "Direct or unknown". To name a link yourself, add
`utm_source` to its address before you share it:

```
https://example.com/?utm_source=cv
https://example.com/blog/?utm_source=linkedin-post
```

A name can have up to 50 letters, digits, dots, dashes and underscores. It replaces the site name in the list.
Don't use it for links between your own pages.

## Check that it works

1. Open your **published** site. The script does nothing on localhost.
2. In the browser's developer tools, open the Network tab and reload. There should be a `POST` to
   `/collect` with status `204`.
3. Open your Worker's address and log in. The view is under "Last hour".

If it isn't there:

| What you see                 | Why                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------- |
| `w.js` is blocked            | An ad blocker or DNS filter, or your site's Content Security Policy (below).          |
| `/collect` answers `403`     | Your site isn't in `ALLOWED_ORIGINS`, or you haven't deployed since adding it.        |
| `/collect` answers `400`     | A `data-metric` name isn't allowed, or the page's path is longer than 300 characters. |
| `204`, but nothing was saved | The browser looks like a bot. Automated and headless browsers are skipped.            |

If your site has a Content Security Policy, allow the Worker in both of these:

```
script-src https://web-metrics.example.workers.dev;
connect-src https://web-metrics.example.workers.dev;
```

## Good to know

- **Several domains share one list of URLs.** Only the path is saved, so `/` on two domains is counted as
  one page. Deploy a separate Worker for each domain to keep them apart.
- **It sets no cookies on your site**, and doesn't store IP addresses. Whether you need to tell your visitors
  about it depends on your local rules.
