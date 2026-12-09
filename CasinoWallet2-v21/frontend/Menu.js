import { auditReportPages } from "./ReportSource.js";

class Menu {
    constructor(items) {
        this.container = document.createElement("nav");
        this.container.className = "menu";
        this.container.id = "application-menu";
        this.container.setAttribute("aria-label", "Navegación principal");
        const brand = document.createElement("a");
        brand.href = "./cuenta.html";
        brand.className = "menu-brand";
        const logo = document.createElement("img");
        logo.className = "menu-brand__logo";
        logo.src = new URL("../backend/src/assets/diamante.png", import.meta.url).href;
        logo.alt = "";
        logo.width = 38;
        logo.height = 36;
        const label = document.createElement("span");
        label.textContent = "Diamante Casino";
        const caption = document.createElement("small");
        caption.textContent = "CasinoWallet";
        label.append(caption);
        brand.append(logo, label);
        this.container.append(brand);
        items.forEach((item) => {
            if (item.items) {
                return this.createGroup(item);
            } else {
                return this.container.append(this.createLink(item));
            }
        });
        this.container.addEventListener("click", (event) => this.navigate(event));
        window.addEventListener("pageshow", (event) => {
            if (!event.persisted) {
                return;
            }
            window.clearTimeout(this.navigationTimer);
            this.container.querySelectorAll(".menu__link--navigating").forEach((link) => {
                link.classList.remove("menu__link--navigating");
            });
            this.container.closest(".app-layout")?.classList.remove("app-layout--leaving");
            this.navigating = false;
        });
    }
    navigate(event) {
        const link = event.target.closest("a.menu__link[href]");
        if (
            !link || link.dataset.action || event.defaultPrevented ||
            event.button !== 0 || event.ctrlKey || event.metaKey ||
            event.shiftKey || event.altKey || link.target || link.hasAttribute("download") ||
            window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
        ) {
            return;
        }
        const destination = new URL(link.href, location.href);
        if (destination.origin !== location.origin || destination.href === location.href) {
            return;
        }
        event.preventDefault();
        if (this.navigating) {
            return;
        }
        this.navigating = true;
        link.classList.add("menu__link--navigating");
        this.container.closest(".app-layout")?.classList.add("app-layout--leaving");
        const duration = getComputedStyle(link).getPropertyValue("--cw-menu-transition").trim();
        const milliseconds = duration.endsWith("ms") ? parseFloat(duration) : parseFloat(duration) * 1000;
        this.navigationTimer = window.setTimeout(() => location.assign(destination.href), Number.isFinite(milliseconds) ? milliseconds : 450);
    }
    createGroup(item) {
        const group = document.createElement("div");
        group.className = "menu__group";
        const title = document.createElement("button");
        title.type = "button";
        title.className = "menu__title";
        title.textContent = item.text;
        const options = document.createElement("div");
        options.className = "menu__options";
        options.id = `menu-group-${this.container.querySelectorAll(".menu__group").length + 1}`;
        const optionsContent = document.createElement("div");
        optionsContent.className = "menu__options-content";
        title.setAttribute("aria-controls", options.id);
        item.items.forEach((option) => {
            return optionsContent.append(this.createLink(option));
        });
        options.append(optionsContent);
        const selected = Boolean(
            options.querySelector('[aria-current="page"]'),
        );
        options.classList.toggle("menu__options--active", selected);
        options.inert = !selected;
        title.setAttribute("aria-expanded", String(selected));
        title.addEventListener("click", () => {
            const open = options.classList.toggle("menu__options--active");
            options.inert = !open;
            title.setAttribute("aria-expanded", String(open));
        });
        group.append(title, options);
        this.container.append(group);
    }
    createLink(item) {
        const link = document.createElement("a");
        link.textContent = item.text;
        link.className = "menu__link";
        if (item.href) {
            link.href = item.href;
            const current = new URL(location.href);
            const target = new URL(item.href, current);
            const page = target.pathname.split("/").at(-1);
            const report = auditReportPages.has(page);
            const sameReportSource = (target.searchParams.get("base") === "B") ===
                (current.searchParams.get("base") === "B");
            const defaultView = {
                "lealtad.html": "points",
                "auditoria.html": "tickets",
                "seguridad.html": "centro",
            }[page];
            const targetView = target.searchParams.get("view");
            const currentView = current.searchParams.get("view") ||
                (page === "auditoria.html" && {
                    "#audit-reports": "consolidated",
                    "#audit-exclusions": "adjustments",
                }[current.hash]) || defaultView;
            if (
                target.pathname === current.pathname &&
                (!report || sameReportSource) &&
                (!targetView || targetView === currentView)
            ) {
                link.setAttribute("aria-current", "page");
            }
        }
        if (item.id) {
            link.id = item.id;
        }
        if (item.action) {
            link.dataset.action = item.action;
            link.href = "#";
            link.addEventListener("click", (event) => {
                return event.preventDefault();
            });
        }
        return link;
    }
    render(parent) {
        parent.classList.add("menu-container");
        parent.parentElement?.classList.add("app-layout");
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "mobile-menu-toggle";
        toggle.textContent = "☰  CasinoWallet · Menú";
        toggle.setAttribute("aria-controls", this.container.id);
        toggle.setAttribute("aria-expanded", "false");
        const close = () => {
            parent.classList.remove("menu-container--open");
            toggle.setAttribute("aria-expanded", "false");
        };
        toggle.addEventListener("click", () => {
            const open = parent.classList.toggle("menu-container--open");
            toggle.setAttribute("aria-expanded", String(open));
        });
        document.addEventListener("keydown", (event) => {
            if (
                event.key === "Escape" &&
                parent.classList.contains("menu-container--open")
            ) {
                close();
                toggle.focus();
            }
        });
        document.addEventListener("pointerdown", (event) => {
            if (!parent.contains(event.target)) {
                close();
            }
        });
        parent.replaceChildren(toggle, this.container);
        parent.parentElement?.classList.add("app-layout--ready");
    }
}
export default Menu;
