const stripQuotes = (raw) => {
    if (!raw || raw.length < 2) {
        return raw || "";
    }
    const first = raw[0];
    const last = raw[raw.length - 1];
    if ((first === "'" || first === '"' || first === "`") && first === last) {
        return raw.slice(1, -1);
    }
    return raw;
};

const getNodeLineRange = (node) => ({
    startLine: node.startPosition.row + 1,
    endLine: Math.max(node.startPosition.row + 1, node.endPosition.row + 1)
});

const buildFunctionSignature = (name, fnNode, isAsyncOverride = false) => {
    const paramsNode = fnNode.childForFieldName("parameters") || fnNode.childForFieldName("parameter");
    const paramsText = paramsNode ? paramsNode.text.replace(/\s+/g, " ").trim() : "()";
    const normalizedParams = paramsText.startsWith("(") ? paramsText : `(${paramsText})`;
    const isAsync = isAsyncOverride || fnNode.text.trimStart().startsWith("async ");
    return `${isAsync ? "async " : ""}${name}${normalizedParams}`.slice(0, 160);
};

const collectCommonJsExports = (rootNode) => {
    const exportedNames = new Set();

    const visit = (node) => {
        if (node.type === "assignment_expression") {
            const left = node.childForFieldName("left");
            const right = node.childForFieldName("right");

            if (left && left.type === "member_expression") {
                const obj = left.childForFieldName("object");
                const prop = left.childForFieldName("property");

                // module.exports = Foo or module.exports = { a, b }
                if (obj?.text === "module" && prop?.text === "exports" && right) {
                    if (right.type === "identifier") {
                        exportedNames.add(right.text);
                    } else if (right.type === "object") {
                        for (const child of right.namedChildren) {
                            if (child.type === "shorthand_property_identifier") {
                                exportedNames.add(child.text);
                            } else if (child.type === "pair") {
                                const valueNode = child.childForFieldName("value");
                                const keyNode = child.childForFieldName("key");
                                if (valueNode?.type === "identifier") {
                                    exportedNames.add(valueNode.text);
                                } else if (keyNode) {
                                    exportedNames.add(keyNode.text);
                                }
                            }
                        }
                    }
                }

                // exports.foo = foo or exports.foo = () => ...
                if (obj?.text === "exports" && prop) {
                    exportedNames.add(prop.text);
                    if (right?.type === "identifier") {
                        exportedNames.add(right.text);
                    }
                }
            }
        }

        for (const child of node.namedChildren) {
            visit(child);
        }
    };

    visit(rootNode);
    return exportedNames;
};

const isInsideExportStatement = (node) => {
    let current = node.parent;
    while (current) {
        if (current.type === "export_statement") {
            return true;
        }
        if (current.type === "statement_block" || current.type === "program") {
            break;
        }
        current = current.parent;
    }
    return false;
};

const extractNamedExports = (rootNode) => {
    const exported = new Set();
    for (const child of rootNode.namedChildren) {
        if (child.type !== "export_statement") {
            continue;
        }
        for (const sub of child.namedChildren) {
            if (sub.type === "export_clause") {
                for (const spec of sub.namedChildren) {
                    if (spec.type === "export_specifier") {
                        const nameNode = spec.childForFieldName("name");
                        if (nameNode) {
                            exported.add(nameNode.text);
                        }
                    }
                }
            } else if (sub.type === "identifier") {
                exported.add(sub.text);
            }
        }
    }
    return exported;
};

/**
 * Extracts functions, classes, methods, interfaces, type aliases, imports,
 * and class inheritance from a Tree-sitter JS/JSX/TS/TSX AST.
 */
const extractFromTree = (tree, languageName) => {
    const rootNode = tree.rootNode;
    const commonJsExports = collectCommonJsExports(rootNode);
    const namedExports = extractNamedExports(rootNode);

    const symbols = [];
    const imports = [];
    const heritage = [];
    const seenImportKeys = new Set();

    const addImport = (specifier, kind, node) => {
        if (!specifier || typeof specifier !== "string") {
            return;
        }
        const line = node.startPosition.row + 1;
        const key = `${kind}:${specifier}`;
        if (seenImportKeys.has(key)) {
            return;
        }
        seenImportKeys.add(key);
        imports.push({ specifier, kind, line });
    };

    const isExportedName = (name, node) =>
        isInsideExportStatement(node) || commonJsExports.has(name) || namedExports.has(name);

    const visitClassBody = (className, bodyNode, classExported) => {
        if (!bodyNode) {
            return;
        }
        for (const member of bodyNode.namedChildren) {
            if (member.type !== "method_definition") {
                continue;
            }
            const nameNode = member.childForFieldName("name");
            const methodName = nameNode ? nameNode.text : null;
            if (!methodName) {
                continue;
            }
            const { startLine, endLine } = getNodeLineRange(member);
            symbols.push({
                name: `${className}.${methodName}`,
                type: "method",
                language: languageName,
                signature: buildFunctionSignature(methodName, member),
                startLine,
                endLine,
                exported: classExported
            });
        }
    };

    const walk = (node, depth = 0) => {
        // 1. ES module imports: import ... from "..."
        if (node.type === "import_statement") {
            const sourceNode = node.childForFieldName("source");
            if (sourceNode) {
                addImport(stripQuotes(sourceNode.text), "esm_import", node);
            }
        }

        // 2. ES module re-exports: export { ... } from "..."
        if (node.type === "export_statement") {
            const sourceNode = node.childForFieldName("source");
            if (sourceNode) {
                addImport(stripQuotes(sourceNode.text), "esm_reexport", node);
            }
        }

        // 3. CommonJS require("...") and dynamic import("...")
        if (node.type === "call_expression") {
            const fnNode = node.childForFieldName("function");
            const argsNode = node.childForFieldName("arguments");
            const fnText = fnNode?.text;
            if ((fnText === "require" || fnNode?.type === "import") && argsNode) {
                const firstArg = argsNode.namedChildren[0];
                if (firstArg && (firstArg.type === "string" || firstArg.type === "template_string")) {
                    const value = stripQuotes(firstArg.text);
                    if (!value.includes("${")) {
                        addImport(value, fnText === "require" ? "cjs_require" : "dynamic_import", node);
                    }
                }
            }
        }

        // 4. Function declarations
        if (node.type === "function_declaration" || node.type === "generator_function_declaration") {
            const nameNode = node.childForFieldName("name");
            const name = nameNode ? nameNode.text : null;
            if (name) {
                const { startLine, endLine } = getNodeLineRange(node);
                symbols.push({
                    name,
                    type: "function",
                    language: languageName,
                    signature: buildFunctionSignature(name, node),
                    startLine,
                    endLine,
                    exported: isExportedName(name, node)
                });
            }
        }

        // 5. Class declarations + methods + extends
        if (node.type === "class_declaration") {
            const nameNode = node.childForFieldName("name");
            const className = nameNode ? nameNode.text : null;
            if (className) {
                const { startLine, endLine } = getNodeLineRange(node);
                const exported = isExportedName(className, node);
                symbols.push({
                    name: className,
                    type: "class",
                    language: languageName,
                    signature: `class ${className}`,
                    startLine,
                    endLine,
                    exported
                });

                const heritageNode = node.namedChildren.find((c) => c.type === "class_heritage");
                if (heritageNode) {
                    const baseId = heritageNode.namedChildren.find(
                        (c) => c.type === "identifier" || c.type === "member_expression"
                    );
                    if (baseId) {
                        heritage.push({
                            className,
                            baseName: baseId.text,
                            line: heritageNode.startPosition.row + 1
                        });
                    }
                }

                const bodyNode = node.childForFieldName("body");
                visitClassBody(className, bodyNode, exported);
            }
        }

        // 6. Top-level or exported arrow / function expressions assigned to variables
        if ((node.type === "lexical_declaration" || node.type === "variable_declaration") && depth <= 2) {
            const exported = isInsideExportStatement(node);
            for (const declarator of node.namedChildren) {
                if (declarator.type !== "variable_declarator") {
                    continue;
                }
                const nameNode = declarator.childForFieldName("name");
                const valueNode = declarator.childForFieldName("value");
                if (!nameNode || nameNode.type !== "identifier" || !valueNode) {
                    continue;
                }
                if (valueNode.type === "arrow_function" || valueNode.type === "function_expression" || valueNode.type === "function") {
                    const name = nameNode.text;
                    const { startLine, endLine } = getNodeLineRange(declarator);
                    symbols.push({
                        name,
                        type: "function",
                        language: languageName,
                        signature: buildFunctionSignature(name, valueNode),
                        startLine,
                        endLine,
                        exported: exported || commonJsExports.has(name) || namedExports.has(name)
                    });
                }
            }
        }

        // 7. TypeScript interfaces & type aliases
        if (node.type === "interface_declaration" || node.type === "type_alias_declaration") {
            const nameNode = node.childForFieldName("name");
            if (nameNode) {
                const name = nameNode.text;
                const { startLine, endLine } = getNodeLineRange(node);
                symbols.push({
                    name,
                    type: node.type === "interface_declaration" ? "interface" : "type_alias",
                    language: languageName,
                    signature: `${node.type === "interface_declaration" ? "interface" : "type"} ${name}`,
                    startLine,
                    endLine,
                    exported: isExportedName(name, node)
                });
            }
        }

        for (const child of node.namedChildren) {
            walk(child, depth + 1);
        }
    };

    walk(rootNode, 0);

    return {
        symbols,
        imports,
        heritage
    };
};

module.exports = {
    extractFromTree
};
