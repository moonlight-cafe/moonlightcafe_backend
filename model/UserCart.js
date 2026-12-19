import mongoose from "mongoose"

export default class UserCart {
        constructor() {
                this._id
                this.customerid = { type: mongoose.Schema.Types.ObjectId, required: true }
                this.servicetype = { type: Number, default: 1 } // 1: Dine-In, 2: Take Away
                this.tableid = { type: String, default: "" }
                this.tableno = { type: String, default: "" }
                this.items = [{
                        foodid: { type: String, required: true },
                        foodcode: { type: String, default: "" },
                        foodname: { type: String, default: "" },
                        quantity: { type: Number, default: 1 },
                        price: { type: String, default: "0" },
                        imageurl: { type: String, default: "" }
                }]
                this.totalamount = { type: Number, default: 0 }
                this.created_at = { type: String, default: "" }
                this.updated_at = { type: String, default: "" }
        }
}
