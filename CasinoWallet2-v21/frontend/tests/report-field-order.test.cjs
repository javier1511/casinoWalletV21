/* Evita que un cambio de orden en una fila deje los datos bajo otro título.
   Comprueba los renderizados explícitos con formatReportValue. Los campos
   calculados y botones se verifican con las pruebas de interacción del DOM. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const parser = require("@babel/parser");
const traverse = require("@babel/traverse").default;
const root = path.resolve(__dirname, "..");

function findFormattedField(expression) {
    if (!expression || typeof expression !== "object") return null;
    if (
        expression.type === "CallExpression" &&
        expression.callee.name === "formatReportValue"
    ) {
        return expression.arguments[0]?.value || null;
    }
    for (const value of Object.values(expression)) {
        if (!value || typeof value !== "object") continue;
        for (const child of Array.isArray(value) ? value : [value]) {
            const field = findFormattedField(child);
            if (field) return field;
        }
    }
    return null;
}

test("el orden de campos formateados coincide con los encabezados de los reportes", () => {
    let checked = 0;
    for (const filename of fs
        .readdirSync(root)
        .filter((name) => name.endsWith(".js"))) {
        const ast = parser.parse(
            fs.readFileSync(path.join(root, filename), "utf8"),
            { sourceType: "module" },
        );
        traverse(ast, {
            VariableDeclarator(variable) {
                const definition = variable.node;
                if (definition.init?.type !== "ArrayExpression") return;
                const fields = definition.init.elements.map((element) => {
                    if (element?.type !== "ObjectExpression") return null;
                    return element.properties.find(
                        (property) => property.key?.name === "field",
                    )?.value?.value;
                });
                if (!fields.some(Boolean)) return;
                const scope =
                    variable.getFunctionParent() ||
                    variable.findParent((item) => item.isProgram());
                scope.traverse({
                    AssignmentExpression(assignment) {
                        const node = assignment.node;
                        if (
                            node.left?.property?.name !== "innerHTML" ||
                            node.right.type !== "TemplateLiteral"
                        )
                            return;
                        const template = node.right;
                        const text = template.quasis
                            .map((part) => part.value.raw)
                            .join("VALUE");
                        const cells = (text.match(/<(?:p|div|td)\b/g) || [])
                            .length;
                        if (
                            cells !== fields.length ||
                            template.expressions.length !== fields.length
                        )
                            return;
                        template.expressions.forEach((expression, index) => {
                            const field = findFormattedField(expression);
                            if (!field || !fields[index]) return;
                            assert.equal(
                                field,
                                fields[index],
                                `${filename}:${node.loc.start.line}, columna ${index + 1}`,
                            );
                            checked++;
                        });
                    },
                });
            },
        });
    }
    assert.ok(
        checked > 150,
        "La revisión debe cubrir los reportes del proyecto",
    );
});
