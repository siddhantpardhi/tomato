const connections = new Set();

export const openStream = (res) => {
    const connection = new AbortController();

    connections.add(connection);
    res.on("close", () => {
        connections.delete(connection);
        connection.abort();
    });

    const send = (data) => {
        if (!res.headersSent) {
            res.writeHead(200, {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache, no-transform",
                Connection: "close",
                "X-Accel-Buffering": "no",
            });
        }
        res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    return { send, signal: connection.signal };
};

export const closeStreams = () => {
    for (const connection of connections) connection.abort();
};
