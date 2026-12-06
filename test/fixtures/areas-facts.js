// Made-up facts for core-areas tests. No real code: names and folders are invented. One .NET-style and one JS-style facts file,
// which is the point: the suggester reads only the neutral shape (projects, elements, components, files).
const dotnet = {
  repo: 'shop',
  projects: [
    { name: 'Shop.Api', kind: 'web', lang: 'C#', file: 'src/Shop.Api/Shop.Api.csproj', refs: ['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Data/Shop.Data.csproj'] },
    { name: 'Shop.Worker', kind: 'worker', lang: 'C#', file: 'src/Shop.Worker/Shop.Worker.csproj', refs: ['src/Shop.Core/Shop.Core.csproj'] },
    { name: 'Shop.Core', kind: 'library', lang: 'C#', file: 'src/Shop.Core/Shop.Core.csproj', refs: [] },
    { name: 'Shop.Data', kind: 'library', lang: 'C#', file: 'src/Shop.Data/Shop.Data.csproj', refs: [] },
    { name: 'Shop.Tests', kind: 'test', lang: 'C#', file: 'tests/Shop.Tests/Shop.Tests.csproj', refs: ['src/Shop.Api/Shop.Api.csproj'] },
  ],
  elements: [
    { key: 'shopapi', name: 'Shop.Api', kind: 'container', project: 'src/Shop.Api/Shop.Api.csproj' },
    { key: 'shopworker', name: 'Shop.Worker', kind: 'container', project: 'src/Shop.Worker/Shop.Worker.csproj' },
    { key: 'db', name: 'Orders DB', kind: 'store', project: null },
  ],
  components: [
    { id: 'c_shopapi_orders', container: 'Shop.Api', name: 'Orders', files: ['src/Shop.Api/Orders/OrdersController.cs', 'src/Shop.Api/Orders/OrdersService.cs'] },
    { id: 'c_shopapi_catalog', container: 'Shop.Api', name: 'Catalog', files: ['src/Shop.Api/Catalog/CatalogController.cs'] },
  ],
  files: [
    'README.md',
    'src/Shop.Api/Shop.Api.csproj', 'src/Shop.Api/Program.cs',
    'src/Shop.Api/Orders/OrdersController.cs', 'src/Shop.Api/Orders/OrdersService.cs',
    'src/Shop.Api/Catalog/CatalogController.cs',
    'src/Shop.Worker/Shop.Worker.csproj', 'src/Shop.Worker/Program.cs', 'src/Shop.Worker/Jobs/Nightly.cs',
    'src/Shop.Core/Shop.Core.csproj', 'src/Shop.Core/Money.cs',
    'src/Shop.Data/Shop.Data.csproj', 'src/Shop.Data/Repo.cs',
    'tests/Shop.Tests/Shop.Tests.csproj', 'tests/Shop.Tests/OrdersTests.cs',
    'docs/notes.md',
  ],
};
// Two repos, JS style: a UI and an API, each with a package.json.
const js = {
  repo: 'Api + Ui',
  repos: ['Api', 'Ui'],
  projects: [
    { name: 'api', kind: 'web', lang: 'JS', file: 'Api/lib/package.json', refs: [] },
    { name: 'ui', kind: 'app', lang: 'TS', file: 'Ui/app/package.json', refs: [] },
  ],
  elements: [
    { key: 'api', name: 'api', kind: 'container', project: 'Api/lib/package.json' },
    { key: 'ui', name: 'ui', kind: 'container', project: 'Ui/app/package.json' },
  ],
  components: [],
  files: [
    'Api/lib/package.json', 'Api/lib/server.js', 'Api/lib/routes/users.js', 'Api/lib/routes/items.js',
    'Ui/app/package.json', 'Ui/app/src/App.tsx', 'Ui/app/src/pages/Home.tsx', 'Ui/public/vendor/lib.js',
  ],
};
const model = (body, extra = '') => `workspace { model { s = softwareSystem "Shop" {\n${body}\n} ${extra} } }`;
module.exports = { dotnet, js, model };
