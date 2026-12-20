export default class SettingsModel {
        constructor() {
                this._id;
                this.key = { type: String, required: true, default: "global" };

                // Operations & Cafe Profile
                this.isShopOpen = { type: Boolean, default: true };
                this.manualOverride = {
                        type: Object,
                        default: {
                                mode: null,
                                slotKey: null,
                                setAt: null,
                                setBy: ""
                        }
                };
                this.closedMessage = {
                        type: String,
                        default: "We are currently closed. Please check back during operating hours."
                };
                this.openingTime = { type: String, default: "10:00" };
                this.closingTime = { type: String, default: "23:00" };
                this.openDays = {
                        type: Array,
                        default: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
                };
                this.breaks = {
                        type: Array,
                        default: []
                };
                this.cafeName = { type: String, default: "Moonlight Cafe" };
                this.tagline = { type: String, default: "Crafted flavors under the moonlight" };
                this.phone = { type: String, default: "" };
                this.email = { type: String, default: "" };
                this.address = { type: String, default: "" };
                this.gstin = { type: String, default: "" };
                this.enableDineIn = { type: Boolean, default: true };
                this.enableTakeAway = { type: Boolean, default: true };
                this.enableReservations = { type: Boolean, default: true };

                // Tax, Billing & Tip
                this.allowTax = { type: Boolean, default: true };
                this.dineInTax = { type: Number, default: 5, min: 0, max: 100 };
                this.takeAwayTax = { type: Number, default: 10, min: 0, max: 100 };
                this.enableServiceCharge = { type: Boolean, default: false };
                this.serviceChargePercent = { type: Number, default: 0, min: 0, max: 100 };
                this.enableTip = { type: Boolean, default: true };
                this.maxTipAmount = { type: Number, default: 999, min: 0, max: 100000 };
                this.invoicePrefix = { type: String, default: "MC-" };
                this.receiptFooter = { type: String, default: "Thank you for visiting Moonlight Cafe!" };

                // Payments
                this.upiId = { type: String, default: "jainilam75-1@okhdfcbank" };
                this.upiPayeeName = { type: String, default: "Moonlight Cafe" };
                this.enableCashDineIn = { type: Boolean, default: true };
                this.enableUpiDineIn = { type: Boolean, default: true };
                this.enableOnlineDineIn = { type: Boolean, default: true };
                this.enableCashTakeAway = { type: Boolean, default: true };
                this.enableUpiTakeAway = { type: Boolean, default: true };
                this.enableOnlineTakeAway = { type: Boolean, default: true };
                this.requireCashierApproval = { type: Boolean, default: true };

                this.recordinfo = { type: Object, default: {} };
        }

        compoundIndex() {
                return [{ key: 1 }];
        }
}
