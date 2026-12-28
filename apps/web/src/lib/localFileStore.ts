export function createLocalFileStore(databaseName: string, storeName: string) {
  let database: Promise<IDBDatabase> | undefined;

  function openDatabase() {
    return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.addEventListener("upgradeneeded", () => {
        request.result.createObjectStore(storeName);
      });
      request.addEventListener("success", () => {
        const db = request.result;
        const forget = () => {
          database = undefined;
          db.close();
        };
        db.addEventListener("close", forget);
        db.addEventListener("versionchange", forget);
        resolve(db);
      });
      request.addEventListener("error", () => {
        database = undefined;
        reject(request.error);
      });
    }));
  }

  async function withStore<A>(
    mode: IDBTransactionMode,
    use: (store: IDBObjectStore) => IDBRequest<A> | void,
  ): Promise<A | undefined> {
    const transaction = (await openDatabase()).transaction(storeName, mode);
    const request = use(transaction.objectStore(storeName));
    await new Promise<void>((resolve, reject) => {
      transaction.addEventListener("complete", () => resolve());
      transaction.addEventListener("abort", () => reject(transaction.error));
      transaction.addEventListener("error", () => reject(transaction.error));
    });
    return request?.result;
  }

  return withStore;
}
