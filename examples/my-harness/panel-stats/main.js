const draw = (data) => [{ type: 'heading', text: 'Tokens per chat' }, { type: 'table', columns: ['Chat', 'Tokens', 'Uncounted'], rows: data.chats.map((c) => [c.title, c.tokens, c.uncounted]) }];
viaExtension({ render: draw, act: draw });
