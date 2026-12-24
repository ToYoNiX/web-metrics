# web-metrics

Private traffic statistics for static sites: a Cloudflare Worker that receives page views and
clicks, stores them in a D1 database, and shows them on a private dashboard. The totals are also
available as JSON, for example for Home Assistant.

No cookies for visitors, and no IP addresses stored. Unique visitors are counted with a salted hash whose salt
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

For a step-by-step guide with an example page, Next.js and troubleshooting, see
[Adding web-metrics to a site](examples/README.md).

## Dashboard

Open the Worker's address, `https://<your-worker>/`, and log in with your `STATS_TOKEN`. The browser stays
logged in for a year, or until you log out or replace the token.

It shows views, visitors and clicks for the last hour, day, week, month or year: over time, for each
URL, and by referrer, button, country and device.

Its colors, fonts and components are the CSS of
[`@toyonix/web-kit`](https://github.com/ToYoNiX/web-kit). Wrangler copies it to `public/kit/` before
every `dev` and `deploy`.

## Endpoints

- `GET /w.js` is the tracking script.
- `POST /collect` saves an event. Only accepts requests from `ALLOWED_ORIGINS`, and skips known bots.
  - View: `{ "type": "view", "path": "/notes/", "referrer": "https://…", "source": "cv" }`
  - Click: `{ "type": "click", "path": "/", "target": "cv" }`
- `GET /stats` returns the totals. Needs `Authorization: Bearer <STATS_TOKEN>`. Refreshed at most
  every 15 minutes.
- `GET /traffic?range=hour|day|week|month|year` returns what the dashboard shows. Needs the same header,
  or the dashboard's login cookie.
- `POST /login` and `POST /logout` set and clear that cookie.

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

`npm run dev` is only for trying out changes. It uses an empty test database on your computer, never the
real one.

Settings are in `wrangler.jsonc`: `ALLOWED_ORIGINS`, and `TIMEZONE` for when a new day starts.

## Deploy

Run these inside `nix develop`, after `npm ci`.

### The first time

For your own copy, on Cloudflare's free plan:

1. `npx wrangler login`, and register a `workers.dev` subdomain if your account has none.
2. `npx wrangler d1 create web-metrics`, then put its id in `database_id` in `wrangler.jsonc`.
3. Set `ALLOWED_ORIGINS` and `TIMEZONE` in `wrangler.jsonc`.
4. `npx wrangler d1 migrations apply web-metrics --remote`
5. `npx wrangler deploy`
6. Create the token. It's the password for your dashboard and for `/stats`; until it's set, nobody can log
   in.

   Generate one and save it in `.env`, which git ignores:

   ```sh
   echo "STATS_TOKEN=$(node -p "crypto.randomBytes(32).toString('hex')")" > .env
   cat .env
   ```

   Then give the same token to the Worker:

   ```sh
   npx wrangler secret put STATS_TOKEN
   ```

   It asks for the value: paste the part after `STATS_TOKEN=` and press Enter. Cloudflare never shows it
   again, so keep your `.env`.

7. Open `https://<your-worker>/` and log in with that token.

To replace the token later, repeat step 6. That logs out every browser, and Home Assistant needs the new
token too.

### After a change

Pushing to GitHub doesn't deploy. Deploy from your computer:

```sh
npm test
npx wrangler d1 migrations apply web-metrics --remote   # only if migrations/ has a new file
npx wrangler deploy
```

If something is wrong, `npx wrangler rollback` brings back the previous version. It doesn't undo changes to
the database.

### Updating the kit

Kit releases don't reach the dashboard by themselves:

```sh
npm update @toyonix/web-kit
npx wrangler deploy
```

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
