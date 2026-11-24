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
        return {
            today: new Date().toLocaleDateString("en-GB"),
            currentTime: new Date().toLocaleTimeString("es-MX", {
                hour12: false,
            }),
        };
    }
    render(dateContainer, timeContainer) {
        dateContainer.appendChild(this.dateLabel);
        dateContainer.appendChild(this.dateValue);
        timeContainer.appendChild(this.timeLabel);
        timeContainer.appendChild(this.timeValue);
    }
}
export default Time;
