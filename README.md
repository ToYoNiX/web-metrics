# web-metrics

Private traffic statistics for static sites: a Cloudflare Worker that receives page views and
clicks, stores them in a D1 database, and serves the totals as JSON, for example to Home Assistant.

No cookies, and no IP addresses stored. Unique visitors are counted with a salted hash whose salt
changes daily, so nobody can be followed from one day to the next.

## Tracking script

Add it to every page:

```html
<script async src="https://<your-worker>/w.js"></script>
```

It sends a view when a page opens, including in-app navigation in single-page apps. To count clicks on
a link or button, give it a name (lowercase letters, digits and dashes):

```html
<a href="/cv.pdf" data-metric="cv">Download CV</a>
```

It does nothing on localhost, and a page keeps working if the Worker can't be reached.

## Endpoints

- `GET /w.js` is the tracking script.
- `POST /collect` saves an event. Only accepts requests from `ALLOWED_ORIGINS`, and skips known bots.
  - View: `{ "type": "view", "path": "/notes/", "referrer": "https://…" }`
  - Click: `{ "type": "click", "path": "/", "target": "cv" }`
- `GET /stats` returns the totals. Needs `Authorization: Bearer <STATS_TOKEN>`. Refreshed at most
  every 15 minutes.

`visitors` over several days adds up each day's visitors: someone who comes back on three days counts
three times.

## Development

```sh
nix develop   # dev shell: Node 24, npm, gh
npm ci
npm test
cp .env.example .env   # then set STATS_TOKEN
npm run dev   # http://localhost:8787
```

Settings are in `wrangler.jsonc`: `ALLOWED_ORIGINS`, and `TIMEZONE` for when a new day starts.

## Deploy

For your own copy, on Cloudflare's free plan:

1. `npx wrangler login`, and register a `workers.dev` subdomain if your account has none.
2. `npx wrangler d1 create web-metrics`, then put its id in `database_id` in `wrangler.jsonc`.
3. Set `ALLOWED_ORIGINS` and `TIMEZONE` in `wrangler.jsonc`.
4. `npx wrangler d1 migrations apply web-metrics --remote`
5. `npx wrangler deploy`
6. `npx wrangler secret put STATS_TOKEN`, with a long random value (`openssl rand -hex 32`).

## Home Assistant

In `secrets.yaml`:

```yaml
web_metrics_url: "https://<your-worker>/stats"
web_metrics_authorization: "Bearer <STATS_TOKEN>"
```

In `configuration.yaml`:

```yaml
rest:
  - resource: !secret web_metrics_url
    headers:
      Authorization: !secret web_metrics_authorization
    scan_interval: 900
    sensor:
      - name: "Website views today"
        unique_id: web_metrics_views_today
        value_template: "{{ value_json.today.views }}"
        unit_of_measurement: "views"
        state_class: measurement
      - name: "Website visitors today"
        unique_id: web_metrics_visitors_today
        value_template: "{{ value_json.today.visitors }}"
        unit_of_measurement: "visitors"
        state_class: measurement
      - name: "Website clicks today"
        unique_id: web_metrics_clicks_today
        value_template: "{{ value_json.today.clicks }}"
        unit_of_measurement: "clicks"
        state_class: measurement
      - name: "Website views all time"
        unique_id: web_metrics_views_all_time
        value_template: "{{ value_json.all_time.views }}"
        unit_of_measurement: "views"
        state_class: total_increasing
      - name: "Website last 30 days"
        unique_id: web_metrics_last_30_days
        value_template: "{{ value_json.last_30_days.views }}"
        unit_of_measurement: "views"
        json_attributes:
          - top_pages
          - top_referrers
          - countries
          - devices
          - clicks
```

The lists are attributes of the last sensor. A Markdown card can show them:

```yaml
type: markdown
title: Top pages, last 30 days
content: |
  {% for page in state_attr('sensor.website_last_30_days', 'top_pages') or [] %}
  - **{{ page.count }}** {{ page.name }}
  {% endfor %}
```

## License

MIT, see [LICENSE](LICENSE).
