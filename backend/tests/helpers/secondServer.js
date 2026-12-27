import { app } from "../../src/app.js";

const server = app.listen(0, () => process.send(server.address().port));
