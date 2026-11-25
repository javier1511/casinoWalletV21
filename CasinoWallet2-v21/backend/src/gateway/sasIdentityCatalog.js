/* Catálogo inicial de sugerencias, no identifica el gabinete físico.
   Fuente: IGT, SAS Game Identification Codes (Table C-1), códigos de familia.
   Los administradores confirman el fabricante y el modelo para cada máquina. */
const knownFamilies = new Map([
    ["A2", {manufacturer:"IGT", platform:"Ascent"}],
    ["N1", {manufacturer:"Novomatic", platform:"Coolfire 1+"}],
    ["N2", {manufacturer:"Novomatic", platform:"Coolfire 2"}],
    ["N5", {manufacturer:"Novomatic", platform:"Coolfire 5"}],
]);
export const suggestSasFamily = gameId => knownFamilies.get(gameId) ?? null;
