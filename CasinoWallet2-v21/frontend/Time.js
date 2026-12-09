class Time {
    constructor() {
        this.dateLabel = document.createElement("p");
        this.dateLabel.textContent = "Fecha";
        this.dateLabel.className = "date__label";
        this.dateValue = document.createElement("p");
        this.dateValue.classList = "date__value";
        this.timeLabel = document.createElement("p");
        this.timeLabel.textContent = "Hora";
        this.timeLabel.className = "time__label";
        this.timeValue = document.createElement("p");
        this.timeValue.classList = "time__value";
        this.update();
    }
    update() {
        const { today, currentTime } = this.getDateTime();
        this.dateValue.textContent = today;
        this.timeValue.textContent = currentTime;
    }
    getDateTime() {
        const now = new Date();
        return {
            today: now.toLocaleDateString("en-GB", {
                timeZone: "America/Mexico_City",
            }),
            currentTime: now.toLocaleTimeString("es-MX", {
                hour12: false,
                timeZone: "America/Mexico_City",
            }),
        };
    }
    render(dateContainer, timeContainer) {
        dateContainer.appendChild(this.dateLabel);
        dateContainer.appendChild(this.dateValue);
        timeContainer.appendChild(this.timeLabel);
        timeContainer.appendChild(this.timeValue);
        if (!this.timer) {
            this.update();
            this.timer = window.setInterval(() => this.update(), 1000);
        }
    }
}
export default Time;
