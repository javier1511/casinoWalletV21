/* =========================================================
   PRUEBAS DE CONTINUIDAD DE FUENTES

   Funciones puras: no modifican carteras, wagering ni SQLite.
   Distinguen intervalos realmente ambiguos de lecturas SAS
   separadas que conservan una misma fuente contable.
========================================================= */

/*
 * Determina si TODO el volumen de apuesta de un intervalo cabe
 * en una misma fuente siguiendo el orden de consumo de la sesión.
 *
 * Entradas: principal y winnings en la misma unidad que wagered
 * (centavos en política jugable; pesos en el servicio legado).
 * Devuelve el nombre de la fuente demostrada, o null.
 * No reparte premios ni utiliza el saldo final para adivinar su origen.
 */
export const stableSourceForWager = ({
    principal,
    winnings,
    wagered,
    replay,
}) => {
    if (!Number.isFinite(wagered) || wagered <= 0) {
        return null;
    }
    const sources = replay
        ? [
              "balance",
              "promotion",
              "promotion_locked",
              "courtesy",
              "promotion_withdrawable",
          ]
        : ["balance", "promotion", "courtesy", "promotion_withdrawable"];
    const buckets = sources.map((source) => {
        return {
            source,
            available:
                Number(principal[source] || 0) +
                (replay && source === "promotion_locked"
                    ? Number(winnings[source] || 0)
                    : 0),
        };
    });
    for (const source of ["balance", "courtesy", "promotion_withdrawable"]) {
        buckets.push({
            source,
            available: Number(winnings[source] || 0),
        });
    }
    /* El capital y sus premios pueden ocupar posiciones distintas en
     el orden de consumo y seguir perteneciendo a la misma cartera.
     Sumar sólo posiciones consecutivas con crédito de esa fuente;
     una cartera distinta con fondos interrumpe la demostración.
      Ejemplo: Cortesía 25.75 + premios de Cortesía 27.50 cubren
     50.00. Si hay premios de Balance entre ambas posiciones,
     no se pueden saltar ni sumar como si fueran Cortesía.
     No utiliza premios futuros del intervalo ni modifica saldos. */
    let firstSource = null;
    let available = 0;
    for (const bucket of buckets) {
        if (bucket.available <= 0) {
            continue;
        }
        if (firstSource === null) {
            firstSource = bucket.source;
        }
        if (bucket.source !== firstSource) {
            return null;
        }
        available += bucket.available;
        if (available >= wagered) {
            return firstSource;
        }
    }
    return null;
};

/* =========================================================
   REAPUESTAS DE UNA ÚNICA FUENTE ENTRE LECTURAS

   Un intervalo puede agrupar varios giros: su coin-in acumulado
   puede superar el crédito al inicio porque reutiliza premios.

   Entradas: principal, winnings, wagered y won en centavos;
   games es el incremento verificado del contador de juegos.
   Resultado: fuente única demostrada, o null si no basta la prueba.

   Requisitos:
   - Hay más de un giro y crédito inicial positivo.
   - Sólo una fuente conserva crédito, incluidos premios anteriores.
   - Los premios de esa fuente regresan a ella misma.
   - Crédito inicial + premios cubre el volumen apostado.

   Excluimos capital promocional: sus premios cambian de suborigen
   a promotion_locked. Una mezcla no se resuelve con esta regla.
   Las cargas y su orden físico se validan antes en el servicio.
========================================================= */
export const recycledSourceForInterval = ({
    principal,
    winnings,
    wagered,
    won,
    games,
}) => {
    if (
        !Number.isSafeInteger(games) ||
        games <= 1 ||
        !Number.isSafeInteger(wagered) ||
        wagered <= 0 ||
        !Number.isSafeInteger(won) ||
        won <= 0
    ) {
        return null;
    }
    const sources = [
        "balance",
        "promotion",
        "promotion_locked",
        "courtesy",
        "promotion_withdrawable",
    ];
    const available = [];
    for (const source of sources) {
        const capital = principal[source] ?? 0;
        const prizes = winnings[source] ?? 0;
        if (
            ![capital, prizes, capital + prizes].every((value) => {
                return Number.isSafeInteger(value) && value >= 0;
            })
        ) {
            return null;
        }
        if (capital + prizes > 0) {
            available.push({
                source,
                amount: capital + prizes,
            });
        }
    }
    if (available.length !== 1 || available[0].source === "promotion") {
        return null;
    }
    const only = available[0];
    const total = only.amount + won;
    if (
        !Number.isSafeInteger(total) ||
        wagered <= only.amount ||
        wagered > total
    ) {
        return null;
    }
    return only.source;
};

/*
 * Ordena una carga dentro de un intervalo con apuestas sólo si:
 * - el número de comienzos conservados coincide con los giros;
 * - todos comenzaron estrictamente DESPUÉS de todas las cargas.
 * Un empate temporal no prueba cuál ocurrió primero.
 */
export const confirmedGameBoundary = (games, starts, loads) => {
    if (
        !Number.isSafeInteger(games) ||
        games <= 0 ||
        starts.length !== games ||
        !loads.length
    ) {
        return false;
    }
    const lastLoad = [...loads]
        .sort((a, b) => {
            if (a < b) {
                return -1;
            } else {
                if (a > b) {
                    return 1;
                } else {
                    return 0;
                }
            }
        })
        .at(-1);
    return starts.every((start) => {
        return start > lastLoad;
    });
};

/*
 * Normaliza instantes sin recortar milisegundos. CURRENT_TIMESTAMP de
 * SQLite se almacena en UTC aunque no incluya Z. Nunca interpreta el
 * día operativo como el instante físico de una lectura.
 */
export const evidenceInstant = (value) => {
    if (typeof value !== "string" || !value.trim()) {
        return null;
    }
    const text = value.trim();
    const normalized =
        /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)
            ? text.replace(" ", "T") + "Z"
            : text;
    const milliseconds = Date.parse(normalized);
    if (Number.isFinite(milliseconds)) {
        return new Date(milliseconds).toISOString();
    } else {
        return null;
    }
};

/*
 * Prueba de fuente invariable cuando las cargas caen entre dos lecturas.
 *
 * No presupone que se apostó después de la última carga. Comprueba cada
 * prefijo posible: antes de cargar, después de la primera carga, etc.
 * En cada prefijo con fondos, la misma primera fuente debe poder cubrir
 * TODO el volumen del intervalo. Si una carga de mayor prioridad cambia
 * la fuente o el capital no alcanza, devuelve null y no inventa reparto.
 *
 * loads usa {source, amount}, ya ordenado por evidencia de despacho.
 * Los importes deben usar la misma unidad de principal y wagered.
 */
export const invariantSourceAcrossLoads = ({
    principal,
    winnings,
    wagered,
    loads,
    replay,
}) => {
    const balance = {
        ...principal,
    };
    let invariant = null;
    const check = () => {
        const hasFunds =
            Object.values(balance).some((value) => {
                return value > 0;
            }) ||
            Object.entries(winnings).some(([source, value]) => {
                return (
                    value > 0 &&
                    source !== "promotion" &&
                    (replay || source !== "promotion_locked")
                );
            });
        if (!hasFunds) {
            return true;
        }
        const source = stableSourceForWager({
            principal: balance,
            winnings,
            wagered,
            replay,
        });
        if (!source || (invariant && source !== invariant)) {
            return false;
        }
        invariant = source;
        return true;
    };
    if (!check()) {
        return null;
    }
    for (let index = 0; index < loads.length;) {
        const first = loads[index];
        const stamp = first.at ?? first.key;
        const group = [first];
        index += 1;
        while (
            stamp !== undefined &&
            index < loads.length &&
            (loads[index].at ?? loads[index].key) === stamp
        ) {
            group.push(loads[index++]);
        }
        // Un empate de reloj no autoriza elegir cuál carga llegó primero.
        // Verificar cada primera carga posible antes de acumular el grupo.
        for (const load of group) {
            if (!Number.isFinite(load.amount) || load.amount <= 0) {
                return null;
            }
            const candidate = {
                ...balance,
                [load.source]: (balance[load.source] || 0) + load.amount,
            };
            const source = stableSourceForWager({
                principal: candidate,
                winnings,
                wagered,
                replay,
            });
            if (!source || (invariant && source !== invariant)) {
                return null;
            }
            invariant = source;
        }
        for (const load of group) {
            balance[load.source] = (balance[load.source] || 0) + load.amount;
        }
        if (!check()) {
            return null;
        }
    }
    return invariant;
};
