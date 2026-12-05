# SS14 Mapper

Edit [Space Station 14](https://spacestation14.com) maps in your browser. Choose the fork that the map belongs to, open a shuttle, station or point of interest, then download your edits as a YAML file for the game. You can work on a map without building the game client or starting a server. The editor is an early prototype.

Choose **Open from build** on the start screen or in the **File** menu to browse a build’s maps by filename or folder. The editor lists `.yml` and `.yaml` files throughout `Resources/Maps` from the public GitHub revision used for the asset pack. Each selection opens a new browser-library copy. Use **Save** to keep edits in this browser or **Download .yml** to export them.

## Development

From the repository root, install the dependencies and start the editor:

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:8767/` for English or `http://127.0.0.1:8767/ru/` for Russian. In VS Code Remote SSH, keep the dev server running in the remote terminal. Under **Ports → Forward a Port**, enter `8767` and open the forwarded address. You can use that port for asset packs too.

To load a fork in the local editor, add its ID to [tools/forks.json](tools/forks.json) if needed. Put its pack under `../ss14mapper-corpus/packs/<id>/`, or point `SS14MAPPER_PACKS` at the directory containing the pack directories. Each pack needs a `manifest.json`. See [Asset packs](#asset-packs) to build one.

Run the tests and make a local build with:

```sh
npm test
MAPPER_SITE_URL=http://127.0.0.1:8767 npm run build
```

For tests that use real maps, see [the corpus tool](tools/corpus.mjs). Set `SS14MAPPER_ENGINE` to a RobustToolbox checkout to compare the noise implementation with the engine source.

## Generate a shuttle with Groq

Sign in, open **New map**, select **Shuttle**, then **Generate a shuttle from a description**.
Choose a build, describe the hull dimensions in tiles and the relative positions of the
compartments, then press **Create**. For example, request a 25 × 21 catamaran with a stern
notch, a port cargo hold, starboard engineering and a bridge joining the hulls at the bow.
Groq's `openai/gpt-oss-120b` supplies overall dimensions and rectangles for individual
rooms, passages and engine pads. Their combined footprint defines the hull. Later parts
can carve a compartment out of an earlier rectangle. The API fits the grid to the requested
dimensions with a limit of 64 × 64 tiles and eight rooms. The editor places doors in shared walls, checks both
ends of diagonal hull pieces and keeps the rooms and their equipment accessible from the
exterior hatch. An invalid layout gets one revision attempt before an error is shown.
Save or download the draft like any other shuttle. Finish power and atmosphere systems
and test flight in the game.

The editor requests `version: 2` at `POST /shuttles/plan`. In the Laravel API,
`App\Services\ShuttleBlueprint::INSTRUCTIONS` and its JSON schema define the model's task.
The API still serves the original plan format to older clients. Create a project key
in the [Groq API keys console](https://console.groq.com/keys) and supply it as `GROQ_API_KEY` in
the API process environment. Keep the key outside Git and the frontend build. Refresh Laravel's
configuration cache if enabled. Local development uses the same API connection described below.
Groq receives the description. The editor keeps the YAML and build assets local during generation.

## Shared map editing

Sign in, open a map and choose **Share map → Start session → Copy link**.
Other signed-in users can open the link to join the current revision. Save
writes a confirmed YAML copy to the browser library. Download exports that
revision. **Keep a local copy** leaves the session.

Sessions use the [Laravel API](https://github.com/lermal/ss14mapper-api) and
its existing Sanctum login. For local development, run the API with its migrations
and set `VITE_API_URL=/api` and `SS14MAPPER_DEV_API` to its local origin before
starting Vite. Configure the editor origin for the API's normal SPA login.
The API stores the map and history in its database. Invitations survive API
restarts and expire after 24 hours without participants. Presence expires after
12 seconds. Reopening an invitation starts a new participant history.

The API includes a standalone YAML command built from this editor. After
changing the map model or patch protocol, run `npm run build:collab-map` and
copy `node_modules/.cache/collaboration-map.mjs` to
`resources/collaboration/map.mjs` in the API repository.

The journal sends each completed gesture as a transaction. The server orders
transactions and checks the previous values and intervening revisions. Cells
are keyed by grid and coordinates, decals by grid and decal ID, and other edits
by entity UID and component. A stale overlapping transaction is rejected in
full. Undo and redo use the same checks against the participant's own history.
Clients poll for revisions and presence about four times per second while idle
and send queued actions on commit. Reconnecting with the same tab retries its
pending sequence number. A gap of more than 256 revisions triggers a fresh
snapshot with the participant's last receipt. Keep the tab open until the pending
count clears.

Brush strokes, shapes, symmetry, moving, rotating, flipping, copy/paste and
deleting selections share their resulting entity, tile and decal edits. The same
journal covers prototype and component changes (including YAML), container
contents, device links, device lists and the map's saved parallax. Selection,
camera, zoom, rulers, tools and background previews stay local to each editor.

Sessions support map formats 6 and 7. Each account can host 32 active sessions. A session supports up to
1024 participant identities, a 16 MiB creation request and a 12 MiB action request. The map and its change log share a 64 MiB payload budget per room.

## Public site hosting


Export `MAPPER_SITE_URL` (the public editor origin) and `VITE_API_URL` (the API origin) in your build environment. Keep deployment values in a private file outside the repository. Run `npm run build` and publish the contents of `dist/`, including the nested HTML files. The build checks the HTML, canonical and language links, sitemap, robots.txt and share image.

Serve `dist/` with nginx's `mime.types`. Include the [query rules](tools/nginx/public-discovery-http.conf) in the `http` block. Choose the routes for your guide:

- **Static guide:** include the [public routes](tools/nginx/public-discovery-server.conf) in the site's `server` block. Serve both `/ru/` and `/guide/ru/` along with their English counterparts.
- **Guides and FAQ from the CMS:** deploy the Laravel API alongside the frontend. Follow the [content setup instructions](docs/content-management.md) to import the guide, route articles and the sitemap to Laravel, and back up the content. Maintainers can open **Guides and FAQ…** in the account menu to preview Markdown, save drafts, publish and reorder entries.

Keep the HTTPS redirect and the routes for the API, packs and hashed assets. In locations with their own `add_header` directives, preserve the security headers from the server block. Run `nginx -t` before reloading nginx.

### Check the deployment

Run `npm run check-site` with the build environment. It checks the four public pages, the language links, the sitemap directive in robots.txt and the content manager entry point. For a domain change, follow the [migration checklist](docs/domain-migration.md) before redirecting the old site. It covers sign-in cookies and maps people have saved in their browsers.

Check these URLs at the origin and through Cloudflare:

| Request | Expected response |
| --- | --- |
| `/?fork=upstream&open=` | `X-Robots-Tag: noindex` and `Cache-Control: private, no-store`. Anyone with the URL can still open it. |
| `/` and `/?fork=upstream` | Indexable HTML with `Cache-Control: no-cache`, including after a visit to a map URL. |
| `/index.html?map=example` | Redirect to `/?map=example`, keeping the map parameter. |
| `/guide` | Redirect to `/guide/`. |
| Missing page or asset | HTTP 404. |

If a Cloudflare rule ignores query strings or overrides the origin's cache headers, bypass the cache for editor and guide HTML, including their aliases. Keep the sitemap directive in the robots.txt response that Cloudflare serves. For a cached 404, check that the origin serves the file before purging its URL.

## Interface translations

Use `/` for the English editor and `/ru/` for Russian. Each page has its own canonical URL and links to the other language with `hreflang`. The page language takes precedence over the browser preference. An old bookmark with `?lang=…` overrides the page language. Switching languages keeps the open map and query parameters.

To add a language, copy the [English catalog](src/locales/en.json) to `src/locales/<language-tag>.json`. Translate the values, keep the keys and tokens such as `{{1}}` and `{{count}}`, and use the [i18next plural forms](https://www.i18next.com/translation-function/plurals) for that language. Rebuild the editor to see the language in the selector. Missing entries use English.

For entity names, descriptions, suffixes and tile names in the palette and context menu, edit the fork's Fluent resources and rebuild its asset pack. The editor uses English for fields the fork lacks in the selected language.

## Asset packs

Build a pack from a checkout of the fork whose maps you want to edit. For example, with an upstream checkout at `../space-station-14`:

```sh
npm run build-pack -- --checkout ../space-station-14 --out ../ss14mapper-corpus/packs/upstream --id upstream
```

Pass `--repo` with the fork's repository URL to record its source. Include the fork's `Resources/{Prototypes,Textures,Locale}`, `Resources/*migration*.yml` and `Content.*` C# sources. From its pinned RobustToolbox checkout, include `Resources/EnginePrototypes`, `Robust.Shared.Maths/Color.cs` and the C# sources for engine component names. The builder reads the fork's code as text. It runs no code from the checkout.

A pack contains `manifest.json` and files named by content hash. Building from the same inputs produces the same files.

| Editor feature | Data in the pack |
| --- | --- |
| Drawing and placement | Entity prototypes with inheritance resolved, tiles, decals, entity and tile migrations, and WebP textures with the first frame of each direction in each RSI state. |
| Device linking | Source and sink ports from prototypes and C# systems, port names and descriptions, `defaultLinks`, device lists for configurators such as air alarms, and network IDs and frequencies. The `devices` field describes how the fork saves links and lists. |
| Centre of mass | Body `mass` from fixture area and density, `massCentre`, tile mass from the content tile definition, and grid fixture density in `tileDensity`. |
| Inspector's **Add component** list | `componentNames` includes types from entity prototypes and classes with `[RegisterComponent]` in the fork and engine sources. The name comes from `[ComponentProtoName]` or the class name without the `Component` suffix. Include the engine sources for types registered there. |

### Building a pack in GitHub Actions

After you approve a fork, the API dispatches the [pack workflow](.github/workflows/build-pack.yml) with `build_id`, `repo`, `branch`, `commit` and `fork_id`. The workflow validates the inputs, including the GitHub repository URL and 40-character commit SHA. The [build script](tools/ci/build-fork.sh) fetches a sparse checkout of that revision and its pinned RobustToolbox. The limits are 2 GB for the checkout, 200 MB for the pack and 30 minutes for the job.

To run the same script on your machine, set `COMMIT_SHA` to the fork revision and choose a work directory for the build:

```sh
tools/ci/build-fork.sh https://github.com/space-wizards/space-station-14 master "$COMMIT_SHA" upstream /tmp/build
```

Find the archive at `/tmp/build/pack.tar.gz`. In Actions, the runner posts it to `{MAPPER_API_URL}/runner/builds/{build_id}/pack`. On failure or cancellation, it posts the reason to `/runner/builds/{build_id}/failed` on the same API.

Set the repository variable `MAPPER_API_URL` to the API origin and the secret `MAPPER_RUNNER_TOKEN` to the runner's bearer token. For the API to dispatch builds, give it a fine-grained personal access token scoped to this repository with **Actions: read and write**.

## AI in development

The project maintainer uses AI tools for some code and tests and decides which changes to merge and release.

## License

The code uses the [MIT license](LICENSE). Game assets retain their own licenses, most often CC-BY-SA 3.0. You can check a sprite's license in the editor.
