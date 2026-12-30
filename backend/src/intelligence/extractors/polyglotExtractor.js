const getNodeLineRange = (node) => ({
    startLine: node.startPosition.row + 1,
    endLine: Math.max(node.startPosition.row + 1, node.endPosition.row + 1)
});

const stripQuotes = (raw = "") => raw.replace(/^["'`<]+|["'`>]+$/g, "").trim();

const firstLineOf = (text = "", maxLen = 160) =>
    String(text).split(/\r?\n/)[0].replace(/\{[\s\S]*$/, "").trim().slice(0, maxLen);

const findFirstIdentifier = (
    node,
    preferredTypes = ["identifier", "type_identifier", "field_identifier", "constant", "name", "simple_identifier"],
    maxDepth = 4
) => {
    if (!node || maxDepth < 0) return null;
    if (preferredTypes.includes(node.type)) {
        return node.text;
    }
    for (const child of node.namedChildren) {
        const found = findFirstIdentifier(child, preferredTypes, maxDepth - 1);
        if (found) return found;
    }
    return null;
};

const getLeadingComment = (node) => {
    const prev = node.previousNamedSibling;
    if (prev && (prev.type === "comment" || prev.type === "line_comment" || prev.type === "block_comment")) {
        const gap = node.startPosition.row - prev.endPosition.row;
        if (gap <= 2) {
            return prev.text
                .replace(/^\/\/\/?\s?|^#\s?|^\/\*+|\*+\/$/gm, "")
                .replace(/^\s*\*\s?/gm, "")
                .trim()
                .slice(0, 400);
        }
    }
    return "";
};

const extractPythonDocstring = (node) => {
    const body = node.childForFieldName("body");
    const firstStmt = body?.namedChildren?.[0];
    if (firstStmt?.type === "expression_statement") {
        const expr = firstStmt.namedChildren[0];
        if (expr?.type === "string") {
            return stripQuotes(expr.text).slice(0, 400);
        }
    }
    return getLeadingComment(node);
};

const detectVisibility = (node, name = "", languageName = "") => {
    const header = firstLineOf(node.text, 100);
    if (languageName === "Python") {
        if (name.startsWith("__") && !name.endsWith("__")) return "private";
        if (name.startsWith("_")) return "protected";
        return "public";
    }
    if (languageName === "Go") {
        return /^[A-Z]/.test(name) ? "public" : "internal";
    }
    if (/\bprivate\b/.test(header)) return "private";
    if (/\bprotected\b/.test(header)) return "protected";
    if (/\b(public|pub|export)\b/.test(header)) return "public";
    return "unknown";
};

/**
 * Polyglot AST extractor using web-tree-sitter parsed trees for Python, Java, Go,
 * Rust, C, C++, C#, PHP, Kotlin, Swift, and Shell.
 */
const extractPolyglotFromTree = (tree, languageName, grammarKey) => {
    const rootNode = tree.rootNode;
    const symbols = [];
    const imports = [];
    const heritage = [];
    const calls = [];
    const seenImports = new Set();

    const addImport = (specifier, kind, line) => {
        const clean = stripQuotes(specifier);
        if (!clean) return;
        const key = `${kind}:${clean}`;
        if (seenImports.has(key)) return;
        seenImports.add(key);
        imports.push({ specifier: clean, kind, line });
    };

    const addSymbol = ({ node, name, type, parentSymbol = null, docComment = "", exported = false, signature = "", confidence = 0.92 }) => {
        if (!name || name.length > 120) return;
        const { startLine, endLine } = getNodeLineRange(node);
        const visibility = detectVisibility(node, name, languageName);
        symbols.push({
            name: parentSymbol ? `${parentSymbol}.${name}` : name,
            type,
            language: languageName,
            signature: signature || firstLineOf(node.text, 160),
            parentSymbol,
            visibility,
            docComment: docComment || getLeadingComment(node),
            startLine,
            endLine,
            exported: Boolean(exported || visibility === "public"),
            parseMethod: "ast",
            confidence
        });
    };

    const walk = (node, context = { containerName: null, containerType: null }) => {
        const type = node.type;
        const line = node.startPosition.row + 1;

        // --- IMPORTS ---
        if (grammarKey === "python") {
            if (type === "import_statement") {
                for (const child of node.namedChildren) {
                    addImport(child.text.split(" as ")[0].trim(), "py_import", line);
                }
            } else if (type === "import_from_statement") {
                const modNode = node.childForFieldName("module_name");
                if (modNode) addImport(modNode.text, "py_from_import", line);
            }
        } else if (grammarKey === "go") {
            if (type === "import_spec") {
                const pathNode = node.childForFieldName("path") || node.namedChildren.find((c) => c.type === "interpreted_string_literal");
                if (pathNode) addImport(stripQuotes(pathNode.text), "go_import", line);
            }
        } else if (grammarKey === "rust") {
            if (type === "use_declaration") {
                const arg = node.childForFieldName("argument") || node.namedChildren[0];
                if (arg) addImport(arg.text, "rust_use", line);
            }
        } else if (grammarKey === "java") {
            if (type === "import_declaration") {
                addImport(node.text.replace(/^import\s+(static\s+)?|;$/g, "").trim(), "java_import", line);
            }
        } else if (grammarKey === "kotlin") {
            if (type === "import_header") {
                addImport(node.text.replace(/^import\s+/, "").trim(), "kotlin_import", line);
            }
        } else if (grammarKey === "c" || grammarKey === "cpp") {
            if (type === "preproc_include") {
                const pathNode = node.childForFieldName("path") || node.namedChildren[0];
                if (pathNode) addImport(stripQuotes(pathNode.text), "c_include", line);
            }
        } else if (grammarKey === "csharp") {
            if (type === "using_directive") {
                addImport(node.text.replace(/^using\s+|;$/g, "").trim(), "cs_using", line);
            }
        } else if (grammarKey === "php") {
            if (type === "namespace_use_declaration") {
                addImport(node.text.replace(/^use\s+|;$/g, "").trim(), "php_use", line);
            }
        } else if (grammarKey === "swift") {
            if (type === "import_declaration") {
                addImport(node.text.replace(/^import\s+/, "").trim(), "swift_import", line);
            }
        }

        // --- CLASSES / STRUCTS / INTERFACES / ENUMS / TRAITS / MODULES / NAMESPACES ---
        if (
            node.parent && (
                type === "class_definition" ||
                type === "class_declaration" ||
                type === "class_specifier" ||
                type === "class" ||
                type === "struct_item" ||
                type === "struct_specifier" ||
                type === "struct_declaration" ||
                type === "interface_declaration" ||
                type === "protocol_declaration" ||
                type === "trait_item" ||
                type === "enum_declaration" ||
                type === "enum_item" ||
                type === "enum_specifier" ||
                type === "module" ||
                type === "mod_item" ||
                type === "namespace_definition" ||
                type === "namespace_declaration"
            )
        ) {
            const nameNode = node.childForFieldName("name");
            const name = nameNode?.text || findFirstIdentifier(node, ["identifier", "type_identifier", "constant", "namespace_identifier", "name"]);

            if (name) {
                let symType = "class";
                if (type.includes("struct")) symType = "struct";
                else if (type.includes("interface") || type.includes("protocol") || type.includes("trait")) symType = "interface";
                else if (type.includes("enum")) symType = "enum";
                else if (type.includes("namespace")) symType = "namespace";
                else if (type === "module" || type === "mod_item") symType = "module";
                else if (grammarKey === "kotlin" && /^\s*(?:public\s+|internal\s+|private\s+)?interface\b/.test(node.text)) symType = "interface";

                const doc = grammarKey === "python" ? extractPythonDocstring(node) : getLeadingComment(node);
                addSymbol({
                    node,
                    name,
                    type: symType,
                    docComment: doc,
                    exported: detectVisibility(node, name, languageName) === "public"
                });

                // Python heritage: class Foo(Bar, Baz)
                if (grammarKey === "python" && type === "class_definition") {
                    const superclasses = node.childForFieldName("superclasses");
                    if (superclasses) {
                        for (const base of superclasses.namedChildren) {
                            if (base.type === "identifier" || base.type === "attribute") {
                                heritage.push({ className: name, baseName: base.text, kind: "extends", line });
                            }
                        }
                    }
                }

                // Java heritage (`superclass` + `super_interfaces`)
                if (grammarKey === "java" && type === "class_declaration") {
                    const superclass = node.childForFieldName("superclass");
                    if (superclass) {
                        const base = findFirstIdentifier(superclass, ["type_identifier", "identifier"]);
                        if (base) heritage.push({ className: name, baseName: base, kind: "extends", line });
                    }
                    const interfacesNode = node.childForFieldName("interfaces") || node.namedChildren.find((c) => c.type === "super_interfaces");
                    if (interfacesNode) {
                        const typeList = interfacesNode.namedChildren.find((c) => c.type === "type_list") || interfacesNode;
                        for (const iface of typeList.namedChildren) {
                            const base = findFirstIdentifier(iface, ["type_identifier", "identifier"]);
                            if (base) heritage.push({ className: name, baseName: base, kind: "implements", line });
                        }
                    }
                }

                // C++ heritage (`base_class_clause`)
                if (grammarKey === "cpp" && type === "class_specifier") {
                    const baseClause = node.namedChildren.find((c) => c.type === "base_class_clause");
                    if (baseClause) {
                        for (const child of baseClause.namedChildren) {
                            const base = findFirstIdentifier(child, ["type_identifier", "qualified_identifier"]);
                            if (base) heritage.push({ className: name, baseName: base, kind: "extends", line });
                        }
                    }
                }

                // C# heritage (`base_list`)
                if (grammarKey === "csharp" && type === "class_declaration") {
                    const baseList = node.namedChildren.find((c) => c.type === "base_list");
                    if (baseList) {
                        for (const child of baseList.namedChildren) {
                            const base = findFirstIdentifier(child, ["identifier", "generic_name"]);
                            if (base) heritage.push({ className: name, baseName: base, kind: "extends", line });
                        }
                    }
                }

                // PHP heritage (`base_clause`, `class_interface_clause`)
                if (grammarKey === "php" && type === "class_declaration") {
                    const baseClause = node.namedChildren.find((c) => c.type === "base_clause");
                    if (baseClause) {
                        const base = findFirstIdentifier(baseClause, ["name", "qualified_name"]);
                        if (base) heritage.push({ className: name, baseName: base, kind: "extends", line });
                    }
                    const ifaceClause = node.namedChildren.find((c) => c.type === "class_interface_clause");
                    if (ifaceClause) {
                        for (const child of ifaceClause.namedChildren) {
                            const base = findFirstIdentifier(child, ["name", "qualified_name"]);
                            if (base) heritage.push({ className: name, baseName: base, kind: "implements", line });
                        }
                    }
                }

                // Kotlin (`delegation_specifier`) & Swift (`inheritance_specifier`)
                if (grammarKey === "kotlin" || grammarKey === "swift") {
                    for (const child of node.namedChildren) {
                        if (child.type === "delegation_specifier" || child.type === "inheritance_specifier") {
                            const base = findFirstIdentifier(child, ["type_identifier", "simple_identifier"]);
                            if (base) heritage.push({ className: name, baseName: base, kind: "extends", line });
                        }
                    }
                }

                const childContainerName = symType === "namespace" || symType === "module" ? context.containerName : name;
                for (const child of node.namedChildren) {
                    walk(child, { containerName: childContainerName, containerType: symType });
                }
                return;
            }
        }

        // Go type_spec: type Server struct { ... } or interface
        if (grammarKey === "go" && type === "type_spec") {
            const nameNode = node.childForFieldName("name");
            const typeNode = node.childForFieldName("type");
            if (nameNode) {
                const symType = typeNode?.type === "interface_type"
                    ? "interface"
                    : typeNode?.type === "struct_type"
                        ? "struct"
                        : "type_alias";
                addSymbol({
                    node,
                    name: nameNode.text,
                    type: symType,
                    exported: /^[A-Z]/.test(nameNode.text)
                });
            }
        }

        // Rust impl block: impl Trait for Type / impl Type
        if (grammarKey === "rust" && type === "impl_item") {
            const traitNode = node.childForFieldName("trait");
            const typeNode = node.childForFieldName("type");
            const targetName = typeNode?.text;
            if (traitNode && targetName) {
                heritage.push({
                    className: targetName,
                    baseName: traitNode.text,
                    kind: "implements",
                    line
                });
            }
            if (targetName) {
                for (const child of node.namedChildren) {
                    walk(child, { containerName: targetName, containerType: "struct" });
                }
                return;
            }
        }

        // --- FUNCTIONS & METHODS ---
        if (
            type === "function_definition" ||
            type === "function_declaration" ||
            type === "function_item" ||
            type === "method_declaration" ||
            type === "method_definition" ||
            type === "method" ||
            type === "singleton_method" ||
            type === "constructor_declaration"
        ) {
            let name = null;
            let parentSymbol = context.containerName;

            if (grammarKey === "c" || grammarKey === "cpp") {
                const declarator = node.childForFieldName("declarator");
                name = findFirstIdentifier(declarator, ["identifier", "field_identifier", "qualified_identifier"]);
                if (name && name.includes("::")) {
                    const parts = name.split("::");
                    parentSymbol = parts.slice(0, -1).join("::");
                    name = parts[parts.length - 1];
                }
            } else if (grammarKey === "go" && type === "method_declaration") {
                const nameNode = node.childForFieldName("name");
                const receiver = node.childForFieldName("receiver");
                name = nameNode?.text || null;
                const recvType = findFirstIdentifier(receiver, ["type_identifier"]);
                if (recvType) parentSymbol = recvType;
            } else if (grammarKey === "bash") {
                const nameNode = node.childForFieldName("name") || node.namedChildren.find((c) => c.type === "word");
                name = nameNode?.text || null;
            } else {
                const nameNode = node.childForFieldName("name");
                name = nameNode?.text || findFirstIdentifier(node, ["identifier", "simple_identifier", "name"]);
            }

            if (name) {
                const isMethod = Boolean(parentSymbol) || type.includes("method") || type === "constructor_declaration";
                const doc = grammarKey === "python" ? extractPythonDocstring(node) : getLeadingComment(node);
                addSymbol({
                    node,
                    name,
                    type: isMethod ? "method" : "function",
                    parentSymbol,
                    docComment: doc,
                    exported: detectVisibility(node, name, languageName) === "public"
                });
            }
        }

        // --- STATIC CALLS ---
        if (type === "call" || type === "call_expression" || type === "method_invocation" || type === "member_call_expression") {
            if (calls.length < 120) {
                const fnNode = node.childForFieldName("function") || node.childForFieldName("name") || node.childForFieldName("method");
                const callee = fnNode?.text?.trim();
                if (callee && callee.length < 60 && !callee.includes("\n")) {
                    calls.push({
                        caller: context.containerName || null,
                        callee,
                        bareCallee: callee.split(/[.:]/).pop(),
                        line
                    });
                }
            }
        }

        for (const child of node.namedChildren) {
            walk(child, context);
        }
    };

    walk(rootNode, { containerName: null, containerType: null });

    return {
        symbols,
        imports,
        heritage,
        calls,
        routes: [],
        hasSyntaxErrors: Boolean(rootNode.hasError),
        parseMethod: "ast",
        languageName
    };
};

module.exports = {
    extractPolyglotFromTree
};
