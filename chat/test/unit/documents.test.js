const zip = Buffer.from('UEsDBAoAAAAAAOKGm10BgqNuCgAAAAoAAAAHAAAAa2VlcC5tZFZJQS1LRVBUDQpQSwMECgAAAAAA4oabXcOTU+gKAAAACgAAAAoAAABwcml2YXRlLm1kVklBLU9NSVQNClBLAQI/AAoAAAAAAOKGm10BgqNuCgAAAAoAAAAHACQAAAAAAAAAIAAAAAAAAABrZWVwLm1kCgAgAAAAAAABABgAEGlxEmaW3QEAAAAAAAAAAAAAAAAAAAAAUEsBAj8ACgAAAAAA4oabXcOTU+gKAAAACgAAAAoAJAAAAAAAAAAgAAAALwAAAHByaXZhdGUubWQKACAAAAAAAAEAGAAZkHESZpbdAQAAAAAAAAAAAAAAAAAAAABQSwUGAAAAAAIAAgC1AAAAYQAAAAAA', 'base64');
const seven = Buffer.from('N3q8ryccAAQAaw0JfQAAAAAAAAAgAAAAAAAAAGNdye8BABNWSUEtS0VQVA0KVklBLU9NSVQNCgAAAIEzB64Pz4CuDA/r6py/Nj3+cG8h8gG2wsh59ZGmQOM4D9HLXLf/9AgYD2x2tVbeqSIb5h0PJmlAMI627sr7sAfcYy4/FH89HSnmQRUX5apxv4xxeeo1MF05Pb2DmhJuFG4nABcGGAEJZQAHCwEAASMDAQEFXQAQAAAMfgoBaN9YKgAA', 'base64');
const doc = Buffer.from('UEsDBBQAAAAIAO2Gm13BtoLbhAAAAKUAAAARAAAAd29yZC9kb2N1bWVudC54bWxFzjELwjAQBeC/Ejq46RUHhxgDQhcnwUHnmMS20EvC5ST139vUweV7HI8Hp4p00b7RBxYzTiHLcmoG5iQBsh08mryLyYele0VCw8tJPZRILlG0Pucx9DjBvm0PgGYMjVZFPqP71EwVqrC+X87bx/XWiY3BdBTsZ1ZQiyqtptXfGP6P6S9QSwECFAAUAAAACADthptdwbaC24QAAAClAAAAEQAAAAAAAAAAAAAAgAEAAAAAd29yZC9kb2N1bWVudC54bWxQSwUGAAAAAAEAAQA/AAAAswAAAAAA', 'base64');
const unsafe = Buffer.from('UEsDBBQAAAAIAO2Gm10fKKpnBAAAAAIAAAAJAAAALi4vYmFkLm1ky8sHAFBLAQIUABQAAAAIAO2Gm10fKKpnBAAAAAIAAAAJAAAAAAAAAAAAAACAAQAAAAAuLi9iYWQubWRQSwUGAAAAAAEAAQA3AAAAKwAAAAAA', 'base64');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const XLSX = require('@e965/xlsx');
const { openStore } = require('../../src/main/store');
const { createApi } = require('../../src/main/api');
const { readAttachment } = require('../../src/main/attach');
const { PDF_B64 } = require('../pdf-fixture');

test('six formats reach the provider request, excluding declined archive members', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'via-docs-'));
  const store = openStore(dir);
  t.after(() => { store.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  function put(name,bytes) {
    const p = path.join(dir,name);
    fs.writeFileSync(p,bytes);
    return p;
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['VIA-CELL',472]]),'Costs');
  const paths = [put('a.md','# VIA-MARK'), put('b.pdf',Buffer.from(PDF_B64,'base64')),
    put('c.docx',doc), put('d.XLS',XLSX.write(book,{type:'buffer',bookType:'xls'})),
    put('e.zip',zip),put('f.7z',seven)];
  let request;
  const dialog = { showOpenDialog: async () => ({filePaths:paths}),
  };
  const api = createApi({ store, dialog, keys:{}, emit(e){
      if (e.type === 'archive') api.selectArchive({id:e.id,files:['keep.md']});
    }, resolve:async ()=>'test',
    stream: async (_,r,signal,onText) => { request=r; onText('ok'); return {usage:{input:12,output:3,reasoning:null}}; } });
  store.saveModel({provider:'local',model:'test',baseUrl:'http://127.0.0.1:1234/v1'});
  const chatId = store.createChat({});
  await api.pickFiles();
  await api.send({chatId,text:'read',paths});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(store.getChat(chatId).total,{tokens:15,uncounted:0,sent:12,received:3});
  const sent = JSON.stringify(request.messages);
  for (const s of ['VIA-MARK','ZEBRA-42','VIA-WORD & text','Costs','VIA-CELL','472']) assert.ok(sent.includes(s),s);
  assert.equal(sent.split('VIA-KEPT').length,3);
  assert.ok(!sent.includes('VIA-OMIT'));
  const project = store.createProject('example');
  await api.addProjectFiles({id:project});
  assert.equal(store.projectFiles(project).length,6);
  await assert.rejects(readAttachment(paths[4],()=>[]),/cancelled/);
  await assert.rejects(readAttachment(put('unsafe.zip',unsafe),()=>[]),/Unsafe/);
  await assert.rejects(readAttachment(put('bad.xls','invalid')),/binary Excel/);
});
