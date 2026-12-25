// ModalMark: the evidence that a component's source is a real modal, and which pack components to suggest marking provides: ["modal"].
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../renderer/modal-mark.js');
const whats = t => (M.evidence(t) || []).map(e => e.what);

test('role dialog together with aria-modal true is evidence, in either quoting or JSX braces', () => {
  const ev = M.evidence('export const Sheet = () => (\n  <div role="dialog" aria-modal={true}>x</div>\n);');
  assert.deepEqual(ev.map(e => [e.line, e.what]), [[2, 'role dialog'], [2, 'aria-modal true']]);
  assert.ok(whats("<section role={'alertdialog'} aria-modal='true' />").includes('role dialog'));
  assert.ok(whats('<div role="dialog" aria-modal>x</div>').includes('aria-modal true'));
});
test('a native <dialog> with showModal() is evidence', () => {
  assert.deepEqual(whats('const r = useRef();\nr.current.showModal();\nreturn <dialog ref={r}>x</dialog>;'), ['showModal() call', 'native <dialog>']);
});
test('a library dialog that is imported and used as a tag is evidence, aliased or namespaced too', () => {
  const lib = (imp, use) => whats(`${imp}\nexport const A = () => ${use};`).length > 0;
  assert.ok(lib("import * as Dialog from '@radix-ui/react-dialog';", '<Dialog.Root><Dialog.Content/></Dialog.Root>'));
  assert.ok(lib("import { Root as R } from '@radix-ui/react-alert-dialog';", '<R open/>'));
  assert.ok(lib("import { Dialog as HDialog } from '@headlessui/react';", '<HDialog onClose={f}/>'));
  assert.ok(lib("import { Dialog } from '@mui/material';", '<Dialog open/>'));
  assert.ok(lib("import Modal from '@mui/material/Modal';", '<Modal open/>'));
  assert.ok(lib("import ReactModal from 'react-modal';", '<ReactModal isOpen/>'));
  assert.ok(lib("import { Modal } from 'antd';", '<Modal open/>'));
  assert.ok(lib("import { Modal } from '@chakra-ui/react';", '<Modal isOpen/>'));
  assert.ok(lib("import { Modal } from 'react-aria-components';", '<Modal/>'));
  assert.ok(lib("import { Modal } from 'react-bootstrap';", '<Modal show/>'));
  assert.ok(lib("import {\n  Modal,\n} from '@mantine/core';", '<Modal opened/>'));
});
test('comments, strings, a lone role, a lone <dialog open>, an unused import and modal={false} are not evidence', () => {
  assert.equal(M.evidence('// <div role="dialog" aria-modal="true">\n/* r.showModal(); <dialog> */'), null);
  assert.equal(M.evidence("const help = 'use role=\"dialog\" and aria-modal=\"true\"';"), null);
  assert.equal(M.evidence('<div role="dialog">x</div>'), null);
  assert.equal(M.evidence('<div role="dialog" aria-modal={false}>x</div>'), null);
  assert.equal(M.evidence('<dialog open>x</dialog>'), null);
  assert.equal(M.evidence("import { Dialog } from '@mui/material';\nexport const A = () => null;"), null);
  assert.equal(M.evidence("import { Root } from '@radix-ui/react-dialog';\nconst a = <Root modal={false} />;"), null);
  assert.equal(M.evidence("import { Modal } from 'some-other-lib';\nconst a = <Modal />;"), null);
  assert.equal(M.evidence(''), null);
});
test('suggest: only bound components that do not provide modal yet, with a known and readable source, sorted by name', () => {
  const src = '<div role="dialog" aria-modal="true" />';
  const manifests = [
    { name: 'Zeta', status: 'bound', source: { path: 'z.tsx' } },
    { name: 'Alpha', status: 'bound', source: { path: 'a.tsx' } },
    { name: 'Done', status: 'bound', provides: ['modal'], source: { path: 'a.tsx' } },
    { name: 'Draft', status: 'minted', source: { path: 'a.tsx' } },
    { name: 'FromMap', status: 'bound' },
    { name: 'Twice', status: 'bound' },
    { name: 'Unread', status: 'bound', source: { path: 'missing.tsx' } }
  ];
  const comps = [{ name: 'FromMap', file: 'a.tsx' }, { name: 'Twice', file: 'a.tsx' }, { name: 'Twice', file: 'b.tsx' }];
  const r = M.suggest({ manifests, sources: { 'a.tsx': src, 'z.tsx': src }, comps });
  assert.deepEqual(r.map(x => [x.name, x.file]), [['Alpha', 'a.tsx'], ['FromMap', 'a.tsx'], ['Zeta', 'z.tsx']]);
  assert.equal(r[0].evidence[0].line, 1);
  assert.equal(M.fileOf({ name: 'Twice' }, comps), null);
});
