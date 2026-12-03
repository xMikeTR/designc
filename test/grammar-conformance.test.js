// Differential test: the canvas locator (dsl-edit.js locate) and Core.parse walk the same tokens
// (Core.tokenize) with two block walks. They must agree on elements and relationships for every DSL
// in the repo and for the edge cases below. This is the invariant that ties the two walks together.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Core = require('../renderer/core.js');
const D = require('../renderer/canvas/dsl-edit.js');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist']);
function findDsl(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) findDsl(path.join(dir, e.name), out); }
    else if (e.name.endsWith('.dsl')) out.push(path.join(dir, e.name));
  }
  return out;
}
const FIXTURES = findDsl(ROOT).sort();

const summary = {
  elements: m => [...m.elements.values()].map(e => [e.id, e.ident, e.kind, e.name, e.parent]),
  relationships: m => m.rels.map(r => [r.src, r.dst]),
};
const locSummary = loc => ({
  elements: loc.elements.map(e => [e.id, e.ident, e.kind, e.name, e.parent ? e.parent.id : null]),
  // Core drops relationships whose endpoints do not resolve; locate keeps them with src/dst undefined
  relationships: loc.relationships.filter(r => r.src && r.dst).map(r => [r.src.id, r.dst.id]),
});
function agree(src, label) {
  const m = Core.parse(src), l = locSummary(D.locate(src));
  assert.deepEqual(l.elements, summary.elements(m), `${label}: elements`);
  assert.deepEqual(l.relationships, summary.relationships(m), `${label}: relationships`);
  return m;
}

test('the repo has DSL fixtures to compare', () => {
  assert.ok(FIXTURES.length >= 20, `found ${FIXTURES.length}`);
});

for (const f of FIXTURES) {
  test(`locate agrees with Core.parse: ${path.relative(ROOT, f)}`, () => {
    agree(fs.readFileSync(f, 'utf8'), f);
  });
}

const EDGE = {
  'nested blocks': `workspace "W" {
  model {
    u = person "User"
    s = softwareSystem "S" {
      a = container "A" "d" "tech" {
        c = component "C"
        component "Anon"
      }
      container "Unnamed parent" { properties { "k" "v" } }
    }
    u -> s "uses"
    u -> a "calls" "HTTPS"
  }
}`,
  '!include is skipped, not expanded': `workspace "W" {
  model {
    !include fares/workers.dsl
    !include "dir/other.dsl"
    a = softwareSystem "A"
    b = softwareSystem "B"
    a -> b
  }
}`,
  'numbers in names and properties': `workspace "W" {
  model {
    s1 = softwareSystem "System 2" {
      properties { "port" 8080 "rank" 3 }
      c2 = container "C2" "d" "Node 20"
    }
    s1 -> c2 "uses" {
      properties { "weight" 10 }
    }
  }
}`,
  'comments of all three kinds': `workspace "W" {
  // line comment
  model {
    # hash comment
    a = softwareSystem "A" /* inline */ "desc"
    /* block
       comment */
    b = softwareSystem "B"
    a -> b "x" // trailing
  }
}`,
  'implicit source inside a block': `workspace "W" {
  model {
    a = softwareSystem "A"
    b = softwareSystem "B" {
      -> a "calls"
      c = container "C" {
        -> b "back" { properties { "d.x" "y" } }
      }
    }
  }
}`,
  'properties on relationships': `workspace "W" {
  model {
    a = softwareSystem "A"
    b = softwareSystem "B"
    a -> b "r" "t" {
      properties {
        "d.kind" "sync"
      }
      tags "x"
    }
  }
}`,
  'views and styles are skipped': `workspace "W" {
  model {
    a = softwareSystem "A"
    b = softwareSystem "B"
    a -> b
  }
  views {
    systemContext a "k" { include * autolayout lr }
    styles { element "Element" { background #ffffff } }
  }
}`,
  'auto ids and unnamed elements': `workspace "W" {
  model {
    person "P"
    softwareSystem "S" { container "K" }
    person
  }
}`,
  'dotted idents and deployment environment': `workspace "W" {
  model {
    a = softwareSystem "A"
    live = deploymentEnvironment "Live" {
      deploymentNode "N" { containerInstance a }
    }
    b = softwareSystem "B"
    a -> b
  }
}`,
};
for (const [name, src] of Object.entries(EDGE)) {
  test(`locate agrees with Core.parse: edge case, ${name}`, () => agree(src, name));
}

test('both walks read the same tokens', () => {
  const src = 'a = person "P" // c\n!include x/y.dsl\n-> 42 {}';
  const toks = D.tokenize(src);
  assert.deepEqual(toks.map(t => t.t), ['id', '=', 'id', 'str', 'include', '->', 'id', '{', '}']);
  for (const t of toks) assert.ok(Number.isInteger(t.s) && t.e > t.s, JSON.stringify(t));
  assert.equal(src.slice(toks[3].s, toks[3].e), '"P"');
  assert.equal(src.slice(toks[4].s, toks[4].e), '!include x/y.dsl');
});
