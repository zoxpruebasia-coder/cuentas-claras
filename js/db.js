// Capa mínima sobre IndexedDB. Todo vive en el dispositivo, sin servidor.

const DB_NAME = 'cuentas-claras';
const DB_VERSION = 1;

export const STORES = ['entries', 'recurring', 'categories', 'meta'];

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Este navegador no permite el almacenamiento local necesario.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('entries')) {
        const store = db.createObjectStore('entries', { keyPath: 'id' });
        store.createIndex('month', 'month');
        store.createIndex('recurringId', 'recurringId');
        store.createIndex('kind', 'kind');
        store.createIndex('categoryId', 'categoryId');
        store.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains('recurring')) {
        const store = db.createObjectStore('recurring', { keyPath: 'id' });
        store.createIndex('kind', 'kind');
      }
      if (!db.objectStoreNames.contains('categories')) {
        const store = db.createObjectStore('categories', { keyPath: 'id' });
        store.createIndex('kind', 'kind');
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('No se pudo abrir la base de datos.'));
    request.onblocked = () => reject(new Error('La base de datos está abierta en otra pestaña.'));
  });
  return dbPromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Operación cancelada.'));
  });
}

export async function get(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readonly');
  return requestResult(tx.objectStore(store).get(key));
}

export async function getAll(store) {
  const db = await openDB();
  const tx = db.transaction(store, 'readonly');
  return requestResult(tx.objectStore(store).getAll());
}

export async function getAllByIndex(store, index, query) {
  const db = await openDB();
  const tx = db.transaction(store, 'readonly');
  return requestResult(tx.objectStore(store).index(index).getAll(query));
}

export async function getAllByRange(store, index, from, to) {
  const db = await openDB();
  const tx = db.transaction(store, 'readonly');
  const range = IDBKeyRange.bound(from, to);
  return requestResult(tx.objectStore(store).index(index).getAll(range));
}

export async function count(store) {
  const db = await openDB();
  const tx = db.transaction(store, 'readonly');
  return requestResult(tx.objectStore(store).count());
}

export async function put(store, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  await transactionDone(tx);
  return value;
}

export async function bulkPut(store, values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const objectStore = tx.objectStore(store);
  for (const value of values) objectStore.put(value);
  await transactionDone(tx);
  return values.length;
}

export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await transactionDone(tx);
}

export async function bulkDelete(store, keys) {
  if (!Array.isArray(keys) || keys.length === 0) return 0;
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const objectStore = tx.objectStore(store);
  for (const key of keys) objectStore.delete(key);
  await transactionDone(tx);
  return keys.length;
}

export async function clear(store) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).clear();
  await transactionDone(tx);
}

export async function clearAll() {
  const db = await openDB();
  const tx = db.transaction(STORES, 'readwrite');
  for (const store of STORES) tx.objectStore(store).clear();
  await transactionDone(tx);
}

export async function exportStores() {
  const data = {};
  for (const store of STORES) data[store] = await getAll(store);
  return data;
}

export async function importStores(data) {
  const db = await openDB();
  const tx = db.transaction(STORES, 'readwrite');
  for (const store of STORES) {
    const objectStore = tx.objectStore(store);
    objectStore.clear();
    const rows = Array.isArray(data[store]) ? data[store] : [];
    for (const row of rows) objectStore.put(row);
  }
  await transactionDone(tx);
}
