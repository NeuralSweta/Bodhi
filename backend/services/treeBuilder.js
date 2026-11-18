
const buildFileTree = (entries) => {
    const root = {
        name: "",
        type: "folder",
        children: []
    };

    for (const entry of entries) {
        const parts = entry.path.split("/");
        let current = root;

        for (let i = 0; i < parts.length; i++) {
            const part = parts[i];

            let child = current.children.find(
                (item) => item.name === part
            );

            if (!child) {
                child = {
                    name: part,
                    path: parts.slice(0, i + 1).join("/"),
                    type: i === parts.length - 1 && entry.type === "blob"
                        ? "file"
                        : "folder",
                    children: []
                };

                current.children.push(child);
            }

            current = child;
        }
    }

    return root.children;
};

module.exports = { buildFileTree };
