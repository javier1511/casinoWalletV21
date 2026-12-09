# 🎨 Guía Rápida - Personalizar Animaciones

## ¿Dónde están los estilos?

Archivo principal: `frontend/styles.css`

## 🔧 Cómo cambiar los tiempos de animación

### OPCIÓN 1: Cambiar tiempos globales (Recomendado)

Busca en `styles.css` estas líneas (aproximadamente línea 70-75):

```css
@media (prefers-reduced-motion: no-preference) {
    @view-transition {
        navigation: auto;
    }

    ::view-transition-old(root),
    ::view-transition-new(root) {
        animation-duration: 0.6s;              /* ← Cambiar aquí */
        animation-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
    }
}
```

**Valores recomendados:**
- `0.3s` - Muy rápido
- `0.5s` - Rápido
- `0.6s` - Normal (actual)
- `0.8s` - Lento
- `1s` - Muy lento

---

## 🎯 Cambiar tiempos específicos

### Botones (línea ~193)

```css
button {
    transition:
        background-position 0.5s cubic-bezier(0.4, 0, 0.2, 1),  /* ← Cambiar aquí */
        box-shadow 0.5s cubic-bezier(0.4, 0, 0.2, 1),           /* ← Cambiar aquí */
        transform 0.5s cubic-bezier(0.4, 0, 0.2, 1);            /* ← Cambiar aquí */
}
```

**Ejemplos:**
```css
/* Más rápido */
transition: background-position 0.3s, box-shadow 0.3s, transform 0.3s;

/* Más lento */
transition: background-position 0.8s, box-shadow 0.8s, transform 0.8s;
```

### Inputs (línea ~220)

```css
input {
    transition:
        border-color 0.4s cubic-bezier(0.4, 0, 0.2, 1),
        box-shadow 0.4s cubic-bezier(0.4, 0, 0.2, 1),
        background-position 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}

input:focus {
    /* ... otras propiedades ... */
    transition: 0.6s cubic-bezier(0.4, 0, 0.2, 1);  /* ← Más lento en focus */
}
```

### Menú (línea ~115)

```css
.menu__title {
    transition: 
        background-color 0.4s cubic-bezier(0.4, 0, 0.2, 1),
        box-shadow 0.4s cubic-bezier(0.4, 0, 0.2, 1),
        transform 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}

.menu__options--active {
    animation: slideInMenu 0.5s cubic-bezier(0.4, 0, 0.2, 1) forwards;
}
```

---

## 🌈 Cambiar colores de relleno

### Botones

Busca línea ~180:

```css
button {
    background: linear-gradient(90deg, var(--cw-primary) 0%, var(--cw-primary-dark) 100%);
    /* ↑ Estos son los colores del gradiente */
}
```

**Cambiar a colores específicos:**
```css
/* Verde */
background: linear-gradient(90deg, #28a745 0%, #1e7e34 100%);

/* Rojo */
background: linear-gradient(90deg, #dc3545 0%, #a02622 100%);

/* Púrpura */
background: linear-gradient(90deg, #6f42c1 0%, #4e2d7f 100%);
```

### Inputs

Busca línea ~220:

```css
input:hover {
    background: linear-gradient(90deg, #f0f8ff 0%, #ffffff 100%);
    /* ↑ Cambiar #f0f8ff por otro color */
}

input:focus {
    background: linear-gradient(90deg, #e6f2ff 0%, #ffffff 100%);
    /* ↑ Cambiar #e6f2ff por otro color */
}
```

**Paleta de colores sugerida:**
```css
/* Azul claro (actual - Recomendado) */
#f0f8ff  /* Alice Blue */
#e6f2ff  /* Más intenso */

/* Verde claro */
#f0fff4  /* Mint cream */
#e0ffe0

/* Amarillo claro */
#fffff0  /* Ivory */
#ffffe0  /* Light yellow */

/* Rosa claro */
#fff0f5  /* Lavender blush */
#ffe4e1  /* Misty rose */
```

---

## 🎬 Cambiar curva de easing

La curva actual es: `cubic-bezier(0.4, 0, 0.2, 1)`

**Curvas alternativas:**

```css
/* Lineal (sin aceleración) */
cubic-bezier(0, 0, 1, 1)
linear

/* Suave entrada y salida */
cubic-bezier(0.25, 0.1, 0.25, 1)
ease-in-out

/* Suave entrada */
cubic-bezier(0.42, 0, 1, 1)
ease-in

/* Suave salida */
cubic-bezier(0, 0, 0.58, 1)
ease-out

/* Rápida entrada, suave salida */
cubic-bezier(0.4, 0, 0.2, 1)  /* Actual - MUY RECOMENDADO */

/* Suave entrada, rápida salida */
cubic-bezier(0.42, 0, 0.58, 1)

/* Mucho rebote */
cubic-bezier(0.68, -0.55, 0.265, 1.55)

/* Poco rebote */
cubic-bezier(0.68, -0.15, 0.265, 1.15)
```

**Usar generador online:**
https://cubic-bezier.com/

---

## 📊 Tabla de cambios rápidos

| Efecto | Cambio | Ubicación |
|--------|--------|-----------|
| Botones más rápido | `0.3s` en line ~193 | `button { transition:` |
| Buttons más lento | `0.8s` en line ~193 | `button { transition:` |
| Inputs más rápido | `0.2s` en line ~220 | `input { transition:` |
| Inputs más lento | `0.8s` en line ~220 | `input { transition:` |
| Menú más rápido | `0.3s` en line ~115 | `.menu__title { transition:` |
| Menú más lento | `0.6s` en line ~115 | `.menu__title { transition:` |
| Gradiente botón | Line ~183 | `button { background:` |
| Gradiente input | Line ~220 | `input:hover { background:` |

---

## 🧪 Deshabilitar animaciones

### Deshabilitar completamente

Busca línea 1 y agrega:

```css
/* Deshabilitar todas las animaciones */
* {
    animation: none !important;
    transition: none !important;
}
```

### Deshabilitar solo transiciones

```css
* {
    transition: none !important;
}
```

### Deshabilitar solo animaciones @keyframes

```css
* {
    animation: none !important;
}
```

---

## 🔄 Volver a valores por defecto

Si los cambios no te gustan, busca esta sección (línea ~1):

```css
/* Revertir a esto */
@keyframes smoothFadeIn {
    from {
        opacity: 0;
        transform: translateY(10px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}
```

O simplemente descarga el archivo original del repositorio.

---

## 💡 Mejores prácticas

1. **Cambios pequeños primero**: Ajusta 0.1s a la vez
2. **Prueba en el navegador**: Abre `frontend/demo-animaciones.html`
3. **Usa DevTools**: F12 → Elements → Edita CSS en tiempo real
4. **Mantén consistencia**: Usa los mismos tiempos en componentes similares
5. **Respeta prefers-reduced-motion**: Algunos usuarios prefieren menos movimiento

---

## 📝 Notas importantes

- Los cambios en `styles.css` toman efecto inmediatamente
- Si usas un build tool (webpack), reconstruye el proyecto
- Los gradientes y colores deben estar en formato hexadecimal o RGB
- Las transiciones se aplican tanto en entrada como en salida
- Cambios extremos pueden afectar la usabilidad

---

## 🆘 Troubleshooting

**P: Las animaciones no se ven**
R: Revisa la consola (F12) por errores CSS. Recarga la página (Ctrl+Shift+R).

**P: Animaciones muy lentas/rápidas**
R: Ajusta los valores en segundos (0.3s, 0.5s, 0.8s).

**P: Colores no cambian**
R: Asegúrate de usar formato hexadecimal (#RRGGBB) o RGB válido.

**P: Algunos elementos no se animan**
R: Verifica que tengan `transition:` definido en sus estilos.

---

**Última actualización**: 2026-11-25
**Versión**: 1.0
