import { AsyncLocalStorage } from "node:async_hooks";
import production from "../database/db.js";

const reportContext = new AsyncLocalStorage();

export function withReportDatabase(database, operation) {
    return reportContext.run(database, operation);
}

export function usesAuditDatabase() {
    return reportContext.getStore() !== undefined;
}

export default Object.freeze({
    prepare(...args) {
        return (reportContext.getStore() ?? production).prepare(...args);
    },
    transaction(...args) {
        return (reportContext.getStore() ?? production).transaction(...args);
    },
});
