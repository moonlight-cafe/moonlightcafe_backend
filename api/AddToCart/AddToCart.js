import { Config, Methods, MainDB } from "../../config/Init.js"
import { getCurrentSettings, evaluateCafeStatus } from "../Masters/Settings.js"
import _AddToCart from "../../model/AddToCart.js"
import _FinalOrders from "../../model/FinalOrders.js"
import _CustomerData from '../../model/CustomerDetails/CustomerDetails.js'
import _Tables from "../../model/Tables.js"
import _OrderRating from "../../model/Rating.js"
import _ShiftTime from "../../model/ShiftTime.js"
import _ShiftAssign from "../../model/ShiftAssign.js"
import _Employees from "../../model/Employees.js"
import _UserCart from "../../model/UserCart.js"

const ObjectId = Methods.getObjectId()
class AddToCart {
        async InsertAddToCart(req, res, next) {
                try {
                        // Enforce cafe open status & operating hours on new orders
                        const settings = await getCurrentSettings();
                        const cafeStatus = evaluateCafeStatus(settings);
                        if (!cafeStatus.isOpen) {
                                req.ResponseBody = {
                                        status: 403,
                                        cafeClosed: true,
                                        message: cafeStatus.message || "We are currently closed. Ordering is unavailable right now."
                                };
                                return next();
                        }

                        const customerid = new ObjectId(req.body.customerid);
                        const servicetype = Number(req.body.servicetype || req.body.data?.[0]?.servicetype || 1);
                        let assignemployees = [];

                        // 1. Check if customer already has items in tblcafe_tempcart
                        const existingCart = await MainDB.getmenual("tblcafe_tempcart", new _AddToCart(), [
                                { $match: { customerid: customerid, servicetype: servicetype } },
                                { $limit: 1 }
                        ]);

                        if (existingCart.ResultData.length > 0 && Array.isArray(existingCart.ResultData[0].assignemployees) && existingCart.ResultData[0].assignemployees.length > 0) {
                                // 2. Reuse existing employees
                                assignemployees = existingCart.ResultData[0].assignemployees;
                        } else {
                                // 3. Assign Chef/Chief and Waiter (prefer active shift assignments for today in IST, then fallback to least-busy active staff)
                                try {
                                        const toISTDateStr = (val) => {
                                                if (!val) return "";
                                                if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
                                                        return val.trim();
                                                }
                                                const d = val instanceof Date ? val : new Date(val);
                                                if (Number.isNaN(d.getTime())) return "";
                                                const parts = new Intl.DateTimeFormat("en-GB", {
                                                        timeZone: "Asia/Kolkata",
                                                        year: "numeric",
                                                        month: "2-digit",
                                                        day: "2-digit"
                                                }).formatToParts(d);
                                                const get = (t) => parts.find((p) => p.type === t)?.value || "";
                                                return `${get("year")}-${get("month")}-${get("day")}`;
                                        };

                                        const now = new Date();
                                        const nowParts = new Intl.DateTimeFormat("en-GB", {
                                                timeZone: "Asia/Kolkata",
                                                year: "numeric",
                                                month: "2-digit",
                                                day: "2-digit",
                                                hour: "2-digit",
                                                minute: "2-digit",
                                                hour12: false
                                        }).formatToParts(now);
                                        const getPart = (t) => nowParts.find((p) => p.type === t)?.value || "";
                                        const todayIST = `${getPart("year")}-${getPart("month")}-${getPart("day")}`;
                                        const currentMinutes = (parseInt(getPart("hour"), 10) % 24) * 60 + parseInt(getPart("minute"), 10);

                                        const pickLeastBusy = (list, regex) => {
                                                const matched = (list || []).filter((e) => e?.role && regex.test(e.role));
                                                matched.sort((a, b) => (a.activeorders?.length || 0) - (b.activeorders?.length || 0));
                                                return matched[0] || null;
                                        };

                                        const allShifts = await MainDB.getmenual("tblcafe_shifttime", new _ShiftTime(), [{ $match: {} }]);
                                        const activeShiftIdSet = new Set();
                                        for (let shift of (allShifts.ResultData || [])) {
                                                const [sh, sm] = (shift.startTime || "00:00").split(":").map((n) => parseInt(n, 10) || 0);
                                                const [eh, em] = (shift.endTime || "00:00").split(":").map((n) => parseInt(n, 10) || 0);
                                                const sM = sh * 60 + sm;
                                                const eM = eh * 60 + em;
                                                const inShift = sM <= eM
                                                        ? (currentMinutes >= sM && currentMinutes <= eM)
                                                        : (currentMinutes >= sM || currentMinutes <= eM);
                                                if (inShift && shift._id) activeShiftIdSet.add(shift._id.toString());
                                        }

                                        let shiftEmployees = [];
                                        if (activeShiftIdSet.size > 0) {
                                                const allAssigns = await MainDB.getmenual("tblcafe_shiftassign", new _ShiftAssign(), [
                                                        { $match: { status: 1 } }
                                                ]);
                                                const activeEmpIds = (allAssigns.ResultData || [])
                                                        .filter((a) =>
                                                                a?.shiftid &&
                                                                activeShiftIdSet.has(a.shiftid.toString()) &&
                                                                toISTDateStr(a.assigndate) === todayIST
                                                        )
                                                        .map((a) => new ObjectId(a.employeeid));

                                                if (activeEmpIds.length > 0) {
                                                        const shiftEmpResp = await MainDB.getmenual("tblcafe_employees", new _Employees(), [
                                                                { $match: { _id: { $in: activeEmpIds }, status: 1 } }
                                                        ]);
                                                        shiftEmployees = shiftEmpResp.ResultData || [];
                                                }
                                        }

                                        let chosenChef = pickLeastBusy(shiftEmployees, /\b(chef|chief)\b/i);
                                        let chosenWaiter = pickLeastBusy(shiftEmployees, /\bwaiter\b/i);

                                        // Fallback individually to least-busy active staff if shift assignment didn't cover a role
                                        if (!chosenChef || !chosenWaiter) {
                                                const allActiveResp = await MainDB.getmenual("tblcafe_employees", new _Employees(), [
                                                        { $match: { status: 1 } }
                                                ]);
                                                const allActive = allActiveResp.ResultData || [];
                                                if (!chosenChef) chosenChef = pickLeastBusy(allActive, /\b(chef|chief)\b/i);
                                                if (!chosenWaiter) chosenWaiter = pickLeastBusy(allActive, /\bwaiter\b/i);
                                        }

                                        if (chosenChef) {
                                                assignemployees.push({
                                                        employeeid: new ObjectId(chosenChef._id),
                                                        employeename: chosenChef.name,
                                                        role: chosenChef.role,
                                                        timestamp: new Date()
                                                });
                                        }

                                        if (chosenWaiter) {
                                                assignemployees.push({
                                                        employeeid: new ObjectId(chosenWaiter._id),
                                                        employeename: chosenWaiter.name,
                                                        role: chosenWaiter.role,
                                                        timestamp: new Date()
                                                });
                                        }
                                } catch (assignError) {
                                        console.error("Error during assignment logic:", assignError);
                                }
                        }

                        const newCart = {
                                customerid: customerid,
                                data: req.body.data,
                                amount: req.body.totalamount,
                                totalamount: req.body.totalamount,
                                servicetype: servicetype,
                                includetip: req.body.includetip,
                                tipamount: req.body.tipamount,
                                assignemployees: assignemployees
                        };

                        const insertdata = await MainDB.executedata("i", new _AddToCart(), "tblcafe_tempcart", newCart);
                        const cartId = insertdata.data ? insertdata.data._id : new ObjectId();

                        // 4. Update employee active orders if a new assignment was made OR if we reuse existing ones for this specific cart item tracking
                        // (Usually we track the cart id which is new for every item in tempcart in this specific setup)
                        try {
                                const orderDetails = { cartid: cartId, customerid: customerid, totalamount: req.body.totalamount };

                                for (let emp of assignemployees) {
                                        const currentEmp = await MainDB.getmenual("tblcafe_employees", new _Employees(), [{ $match: { _id: new ObjectId(emp.employeeid) } }]);
                                        if (currentEmp.ResultData.length > 0) {
                                                let arr = currentEmp.ResultData[0].activeorders || [];
                                                arr.push(orderDetails);
                                                await MainDB.Update("tblcafe_employees", new _Employees(), [{ _id: new ObjectId(emp.employeeid) }, { activeorders: arr }]);
                                        }
                                }
                        } catch (updateEmpError) {
                                console.error("Error updating employee active orders:", updateEmpError);
                        }

                        // 5. Clear active basket in DB now that the order has been submitted
                        try {
                                const modelActiveCart = MainDB.createmodel("tblcafe_activecart", new _UserCart());
                                await modelActiveCart.objModel.deleteMany({
                                        customerid: customerid,
                                        servicetype: servicetype
                                });
                        } catch (clearCartErr) {
                                console.error("Error clearing active cart on order placement:", clearCartErr);
                        }

                        // 6. Send notification to assigned employees (+ admins); fallback to all active employees if none assigned
                        try {
                                const recipientSet = new Set(
                                        (assignemployees || [])
                                                .map((e) => (e?.employeeid ? e.employeeid.toString() : ""))
                                                .filter(Boolean)
                                );

                                if (recipientSet.size === 0) {
                                        const activeEmpsResp = await MainDB.getmenual("tblcafe_employees", new _Employees(), [
                                                { $match: { status: 1 } },
                                                { $project: { _id: 1 } }
                                        ]);
                                        (activeEmpsResp?.ResultData || []).forEach((e) => {
                                                if (e?._id) recipientSet.add(e._id.toString());
                                        });
                                }

                                (Config.ADMIN_USER_IDS || []).forEach((id) => {
                                        if (id) recipientSet.add(id.toString());
                                });

                                const recipients = Array.from(recipientSet);
                                if (recipients.length > 0) {
                                        let customerName = req.body.customername || "";
                                        let tableLabel = "";

                                        if (!customerName) {
                                                const custResp = await MainDB.getmenual("tblcafe_customerdetails", new _CustomerData(), [
                                                        { $match: { _id: customerid } },
                                                        { $project: { name: 1 } },
                                                        { $limit: 1 }
                                                ]);
                                                customerName = custResp?.ResultData?.[0]?.name || "A customer";
                                        }

                                        if (Number(servicetype) === 1) {
                                                const tblResp = await MainDB.getmenual("tblcafe_tables", new _Tables(), [
                                                        { $match: { usedby: customerid, isavailable: 0 } },
                                                        { $project: { number: 1 } },
                                                        { $limit: 1 }
                                                ]);
                                                if (tblResp?.ResultData?.[0]?.number !== undefined) {
                                                        tableLabel = ` (Table ${tblResp.ResultData[0].number})`;
                                                }
                                        }

                                        const itemsList = Array.isArray(req.body.data) ? req.body.data : [];
                                        const totalItems = itemsList.reduce((sum, item) => sum + (parseInt(item?.quantity, 10) || 1), 0);
                                        const serviceLabel = Number(servicetype) === 1 ? "Dine-In" : "Take-Away";
                                        const amountNum = parseFloat(req.body.totalamount || 0);
                                        const itemsText = totalItems === 1 ? "1 item" : `${totalItems} items`;

                                        MainDB.sendNotifications({
                                                tousers: recipients,
                                                payload: {
                                                        title: `New ${serviceLabel} Order!`,
                                                        body: `${customerName} placed a ${serviceLabel} order${tableLabel} • ${itemsText} • ₹${amountNum.toFixed(2)}`,
                                                        type: "ORDER",
                                                        typeid: cartId.toString(),
                                                        pagename: "running-orders",
                                                        clickaction: "/running-orders",
                                                        notificationcolor: "#47d9a8"
                                                }
                                        }).catch((notifErr) => {
                                                console.error("Error sending order placement notification:", notifErr);
                                        });
                                }
                        } catch (notifyErr) {
                                console.error("Error preparing order placement notification:", notifyErr);
                        }

                        req.ResponseBody = {
                                status: 200,
                                message: "Cart Inserted successfully"
                        };
                        next();

                } catch (err) {
                        console.error("Error: ", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async ViewCart(req, res, next) {
                try {
                        const data = await MainDB.getmenual("tblcafe_tempcart",
                                new _AddToCart(),
                                [
                                        { $match: { customerid: new ObjectId(req.body.customerid), servicetype: req.body.servicetype } },
                                        { $sort: { _id: -1 } }
                                ])
                        req.ResponseBody = {
                                status: 200,
                                message: "View Cart",
                                data: data.ResultData
                        }
                        next()
                } catch (err) {
                        console.error("Error: ", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async DineinBilling(req, res, next) {
                try {
                        let ResponseBody = {}
                        const data = await MainDB.getmenual("tblcafe_tempcart",
                                new _AddToCart(),
                                [
                                        { $match: { customerid: new ObjectId(req.body.customerid), servicetype: req.body.servicetype } },
                                        { $sort: { _id: -1 } }
                                ])

                        if (!data.ResultData.length) {
                                ResponseBody.status = 400
                                ResponseBody.message = "No Orders Found!"
                                req.ResponseBody = ResponseBody
                                return next()
                        }

                        const itemMap = new Map()
                        let subtotal = 0
                        data.ResultData.forEach(order => {
                                if (Array.isArray(order.data)) {
                                        order.data.forEach(item => {
                                                const price = parseFloat(item.price || 0)
                                                const qty = parseInt(item.quantity || 1, 10)
                                                subtotal += price * qty

                                                const key = item.foodid
                                                        ? `${item.foodid.toString()}_${price}`
                                                        : `${String(item.foodname || "").trim().toLowerCase()}_${price}`

                                                if (itemMap.has(key)) {
                                                        itemMap.get(key).quantity += qty
                                                } else {
                                                        itemMap.set(key, {
                                                                foodid: item.foodid,
                                                                foodcode: item.foodcode || "",
                                                                foodname: item.foodname || "",
                                                                quantity: qty,
                                                                price: price,
                                                                imageurl: item.imageurl || ""
                                                        })
                                                }
                                        })
                                }
                        })
                        const newData = Array.from(itemMap.values())
                        const tipAmount = parseFloat(req.body.tipamount || 0)
                        let taxPercent = 0
                        let taxAmount = 0
                        let totalAmount = 0

                        if (Config.allowtax === 1) {
                                taxPercent = req.body.servicetype == 1 ? Config.taxdetails.dineintax : Config.taxdetails.takeawaytax || 0
                                taxAmount = (subtotal * taxPercent) / 100
                                totalAmount = subtotal + taxAmount + tipAmount
                        } else {
                                totalAmount = subtotal + tipAmount
                        }

                        const lastorder = await MainDB.getmenual("tblcafe_finalorders", new _FinalOrders(), [{ $match: {} }, { $project: { orderno: 1 } }, { $sort: { _id: -1 } }, { $limit: 1 }])

                        let newOrderNumber = "ORD0000001";

                        if (lastorder.ResultData.length > 0 && lastorder.ResultData[0].orderno) {
                                const lastNum = parseInt(lastorder.ResultData[0].orderno.replace("ORD", ""));
                                const nextNum = lastNum + 1;
                                newOrderNumber = "ORD" + nextNum.toString().padStart(7, '0');
                        }

                        // Extract assignemployees from the first cart record (they should all be the same for this customer)
                        const assignemployees = data.ResultData[0].assignemployees || [];

                        const insertObj = {
                                orderno: newOrderNumber,
                                customerid: new ObjectId(req.body.customerid),
                                customername: req.body.customername,
                                servicetype: req.body.servicetype,
                                tableno: req.body.tableno,
                                orderid: req.body.orderid,

                                data: newData,

                                amount: subtotal,
                                includetip: req.body.includetip,
                                tipamount: tipAmount,

                                allowtax: Config.allowtax,
                                taxpercent: taxPercent,
                                taxamount: taxAmount,
                                totalamount: totalAmount,

                                paymentmode: "Pending",
                                paymentmethod: 0,
                                ispaid: 0,
                                adminstatus: 0,
                                assignemployees: assignemployees
                        }

                        const insertdata = await MainDB.executedata('i', new _FinalOrders(), "tblcafe_finalorders", insertObj)

                        await MainDB.DeleteMany('tblcafe_tempcart', new _AddToCart(), { customerid: new ObjectId(req.body.customerid), servicetype: req.body.servicetype })
                        req.ResponseBody = {
                                status: insertdata.status,
                                message: insertdata.message,
                                data: insertdata.data
                        }

                        next()
                } catch (error) {
                        console.error("Error: ", error);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async ListDineinBilling(req, res, next) {
                try {
                        const fetchData = await MainDB.getmenual("tblcafe_finalorders", new _FinalOrders(), [{ $match: { _id: new ObjectId(req.body.orderid), customerid: new ObjectId(req.body.customerid) } }, { $sort: { _id: -1 } }, { $limit: 1 }])
                        req.ResponseBody = {
                                status: 200,
                                message: "Data Found",
                                data: fetchData.ResultData
                        }
                        next()
                } catch (error) {
                        console.error("Error: ", error);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async CustomerDineinPayment(req, res, next) {
                try {
                        let ResponseBody = {}

                        const orderId = new ObjectId(req.body._id)

                        let checkOrder = await MainDB.getmenual(
                                "tblcafe_finalorders",
                                new _FinalOrders(),
                                [{ $match: { _id: orderId } }]
                        )

                        if (!checkOrder.ResultData.length) {
                                ResponseBody.status = 400
                                ResponseBody.message = "Order not Found!!!"
                                req.ResponseBody = ResponseBody
                                return next()
                        }

                        const order = checkOrder.ResultData[0]

                        let updateObj = {
                                paymentmode: req.body.paymentmethod == 1 ? "Cash" : "UPI",
                                paymentmethod: req.body.paymentmethod,
                                adminstatus: 1,
                                updated_at: Methods.getdatetimeisostr(),
                        }

                        let UpdatePayment = await MainDB.Update(
                                "tblcafe_finalorders",
                                new _FinalOrders(),
                                [{ _id: orderId }, updateObj]
                        )

                        /* ================= FIREBASE NOTIFICATION ================= */

                        const adminIds = Config.ADMIN_USER_IDS

                        if (req.body.paymentmethod == 1) {
                                await MainDB.sendNotifications({
                                        tousers: adminIds,
                                        payload: {
                                                title: "Cash Payment Request",
                                                body: `Cash payment requested for Order ${order.orderno}`,
                                                type: "PAYMENT",
                                                typeid: orderId.toString(),
                                                pagename: "dinein-order",
                                                clickaction: "/verify_payment",
                                                clickflag: 1,
                                                sid: checkOrder.ResultData[0].customerid.toString()
                                        }
                                })
                        } else {
                                await MainDB.sendNotifications({
                                        tousers: [...adminIds],
                                        payload: {
                                                title: "Payment Successful",
                                                body: `Payment completed for Order #${order.orderno}`,
                                                type: "PAYMENT",
                                                typeid: orderId.toString(),
                                                pagename: "order-details",
                                                clickaction: "/orders",
                                                clickflag: 1
                                        }
                                })
                        }

                        /* ========================================================== */

                        try {
                                const emps = await MainDB.getmenual("tblcafe_employees", new _Employees(), [{ $match: {} }]);
                                for (let emp of (emps.ResultData || [])) {
                                        let arr = emp.activeorders || [];
                                        let newArr = arr.filter(o => o.customerid.toString() !== order.customerid.toString());
                                        if (arr.length !== newArr.length) {
                                                await MainDB.Update("tblcafe_employees", new _Employees(), [{ _id: new ObjectId(emp._id) }, { activeorders: newArr }]);
                                        }
                                }
                        } catch (unassignErr) {
                                console.error("Error unassigning:", unassignErr);
                        }

                        ResponseBody.status = UpdatePayment.status
                        ResponseBody.message =
                                UpdatePayment.status == 200
                                        ? req.body.paymentmethod == 1
                                                ? "Payment Request Sent to Admin."
                                                : "Payment Successful."
                                        : UpdatePayment.message

                        req.ResponseBody = ResponseBody
                        next()

                } catch (error) {
                        console.error("Error: ", error)
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async ListPendingPayments(req, res, next) {
                try {
                        let ResponseBody = {}
                        const PaginationInfo = req.body.paginationinfo;
                        const requiredPage = { pageno: PaginationInfo.pageno, skip: (PaginationInfo.pageno - 1) * PaginationInfo.pagelimit, pagelimit: PaginationInfo.pagelimit };
                        const pipeline = [];
                        if (PaginationInfo.filter.fromdate && PaginationInfo.filter.todate) {
                                pipeline.push(
                                        {
                                                $addFields: {
                                                        create_at_formatted: {
                                                                $dateToString: {
                                                                        timezone: "Asia/Kolkata",
                                                                        format: "%Y-%m-%d",
                                                                        date: "$createdAt",
                                                                }
                                                        }
                                                }
                                        },
                                        {
                                                $match: {
                                                        create_at_formatted: {
                                                                $gte: PaginationInfo.filter.fromdate,
                                                                $lte: PaginationInfo.filter.todate
                                                        }
                                                }
                                        }
                                );
                                delete PaginationInfo.filter.fromdate
                                delete PaginationInfo.filter.todate
                        }
                        const sort = Object.keys(PaginationInfo.sort).length !== 0 ? PaginationInfo.sort : { _id: -1 };
                        pipeline.push(...Methods.GetPipelineForFilter(PaginationInfo.filter));
                        const searchtext = req.body.searchtext || ""
                        const projection = PaginationInfo.projection ? PaginationInfo.projection : {};

                        if (searchtext !== "") {
                                pipeline.push(...Methods.GetGlobalSearchFilter(new _FinalOrders(), searchtext))
                        }

                        const checkOrders = await MainDB.getmenual("tblcafe_finalorders", new _FinalOrders(), pipeline, requiredPage, sort, false, projection)

                        ResponseBody.status = 200
                        ResponseBody.message = "Orders Fetched"
                        ResponseBody.data = checkOrders.ResultData
                        ResponseBody.totaldocs = checkOrders.totaldocs
                        ResponseBody.currentpage = checkOrders.currentpage
                        ResponseBody.nextpage = checkOrders.nextpage
                        req.ResponseBody = ResponseBody
                        next()
                } catch (error) {
                        console.error("Error: ", error);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async ReceivePendingPayments(req, res, next) {
                try {
                        let ResponseBody = {}
                        const customerdetails = await MainDB.Update('tblcafe_customerdetails', new _CustomerData(), [{ _id: new ObjectId(req.body.customerid) }, { tblno: "", redirecturl: "", tableid: null }])
                        await MainDB.UpdateMany("tblcafe_tables", new _Tables(), [{ usedby: new ObjectId(req.body.customerid) }, { $set: { isavailable: 1, usedby: null, usedbyname: "", usedbyemail: "", usedbycontact: "", usedat: "", freedbyadmin: false } }]);

                        const verifypayment = await MainDB.Update("tblcafe_finalorders", new _FinalOrders(), [{ _id: new ObjectId(req.body._id) }, { adminstatus: req.body.status, ispaid: req.body.status == 2 ? 1 : 0 }])

                        let template = Config.emailtemplates['billing'];
                        const orderItemsHTML = Methods.generateOrderItemsHTML(verifypayment.data.data);

                        const senddata = {
                                ordno: verifypayment.data.orderno,
                                orddate: Methods.formatDateToCustom(verifypayment.data.createdAt),
                                customer: verifypayment.data.customername,
                                tblno: verifypayment.data.servicetype == 1 ? verifypayment.data.tableno : "-",
                                service: Methods.getServiceType(verifypayment.data.servicetype),
                                paymentmode: verifypayment.data.paymentmethod === 1 ? 'Cash' : 'UPI',
                                amount: `₹${verifypayment.data.amount}`,
                                tipamount: `₹${verifypayment.data.tipamount}`,
                                taxpercent: verifypayment.data.taxpercent,
                                taxamount: `₹${verifypayment.data.taxamount}`,
                                totalamount: `₹${verifypayment.data.totalamount}`,
                                orderitems: orderItemsHTML,
                                data: verifypayment.data.data,
                                appurl: Config.moonlightcafe
                        };

                        await MainDB.sendMail('', [customerdetails.data.email], template, '', senddata);

                        const uploaded = await Methods.GenerateBillHTML(senddata)

                        if (uploaded !== "") {
                                await MainDB.Update("tblcafe_finalorders", new _FinalOrders(), [
                                        { _id: new ObjectId(req.body._id) },
                                        { bill: uploaded }
                                ]);
                        }

                        try {
                                const emps = await MainDB.getmenual("tblcafe_employees", new _Employees(), [{ $match: { activeorders: { $exists: true } } }]);
                                for (let emp of (emps.ResultData || [])) {
                                        let arr = emp.activeorders || [];
                                        let newArr = arr.filter(o => o.customerid.toString() !== req.body.customerid.toString());
                                        if (arr.length !== newArr.length) {
                                                await MainDB.Update("tblcafe_employees", new _Employees(), [{ _id: new ObjectId(emp._id) }, { activeorders: newArr }]);
                                        }
                                }
                        } catch (unassignErr) {
                                console.error("Error unassigning:", unassignErr);
                        }

                        ResponseBody.status = verifypayment.status
                        ResponseBody.message = verifypayment.status == 200 ? "Payment Received" : verifypayment.message
                        ResponseBody.bill = uploaded
                        req.ResponseBody = ResponseBody
                        next()
                } catch (error) {
                        console.error("Error: ", error);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async CheckAdminPaymentReceivedStatus(req, res, next) {
                try {
                        let ResponseBody = {}
                        const fetchadminstatus = await MainDB.getmenual("tblcafe_finalorders", new _FinalOrders(), [{ $match: { _id: new ObjectId(req.body._id) } }])

                        if (!fetchadminstatus.ResultData.length) {
                                ResponseBody.status = 400
                                ResponseBody.message = "Customer Order not Found !!"
                                req.ResponseBody = ResponseBody
                                return next()
                        }

                        if (fetchadminstatus.ResultData[0].adminstatus == 1) {
                                ResponseBody.status = 400
                                ResponseBody.message = "Admin Payment received Pending!!"
                                req.ResponseBody = ResponseBody
                                return next()
                        }

                        ResponseBody.status = 200
                        ResponseBody.message = "Payment Received!!"
                        req.ResponseBody = ResponseBody
                        return next()


                } catch (error) {
                        console.error("Error: ", error);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async ViewPastOrders(req, res, next) {
                try {
                        const fetchData = await MainDB.getmenual("tblcafe_finalorders", new _FinalOrders(), [{ $match: { customerid: new ObjectId(req.body.customerid), servicetype: { $in: req.body.servicetype } } }, { $sort: { _id: -1 } }])
                        req.ResponseBody = {
                                status: 200,
                                message: "Data Found",
                                data: fetchData.ResultData
                        }
                        next()
                } catch (error) {
                        console.error("Error: ", error);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async VerifyOrder(req, res, next) {
                try {
                        let ResponseBody = {}
                        const fetchData = await MainDB.getmenual("tblcafe_finalorders", new _FinalOrders(), [{ $match: { _id: new ObjectId(req.body._id) } }])

                        if (!fetchData.ResultData.length) {
                                ResponseBody.status = 400
                                ResponseBody.message = "Order not found. Please check the order ID."
                                req.ResponseBody = ResponseBody
                                return next()
                        }
                        if (req.body.verifyrateing) {
                                const fetchRating = await MainDB.getmenual("tblcafe_ratings", new _OrderRating(), [{ $match: { orderid: new ObjectId(req.body._id) } }])
                                if (fetchRating.ResultData.length) {
                                        ResponseBody.status = 400
                                        ResponseBody.message = "You have already submitted a rating for this order."
                                        req.ResponseBody = ResponseBody
                                        return next()
                                }
                        }

                        ResponseBody.status = 200
                        ResponseBody.message = Config.resstatuscode['200']
                        req.ResponseBody = ResponseBody
                        next()

                } catch (error) {
                        console.error("Error: ", error);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }










        async RatingAdd(req, res, next) {
                try {
                        const orderdata = await MainDB.getmenual("tblcafe_finalorders", new _FinalOrders(), [{ $match: { _id: new ObjectId(req.body.orderid) } }])

                        if (!orderdata.ResultData.length) {
                                req.ResponseBody = {
                                        status: 400,
                                        message: "Order not found."
                                }
                                return next()
                        }
                        req.body.service = orderdata.ResultData[0].servicetype

                        const adddata = await MainDB.executedata("i", new _OrderRating(), "tblcafe_ratings", req.body)


                        req.ResponseBody = {
                                status: adddata.status,
                                message: adddata.status == 200 ? "Thank you for your rating." : adddata.message
                        }
                        next()
                } catch (error) {

                }
        }

        async ListRating(req, res, next) {
                try {
                        var PaginationInfo = req.body.paginationinfo;
                        const requiredPage = { pageno: PaginationInfo.pageno, skip: (PaginationInfo.pageno - 1) * PaginationInfo.pagelimit, pagelimit: PaginationInfo.pagelimit };
                        var pipeline = [];
                        var sort = Object.keys(PaginationInfo.sort).length !== 0 ? PaginationInfo.sort : {};
                        pipeline.push(...Methods.GetPipelineForFilter(PaginationInfo.filter));
                        const searchtext = req.body.searchtext || ""
                        let projection = PaginationInfo.projection ? PaginationInfo.projection : {};

                        if (searchtext !== "") {
                                pipeline.push(...Methods.GetGlobalSearchFilter(new _OrderRating(), searchtext))
                        }

                        const fetchdata = await MainDB.getmenual("tblcafe_ratings", new _OrderRating(), pipeline, requiredPage, sort, false, projection)
                        const ratingRows = fetchdata.ResultData || []

                        // Enrich each rating with orderno from tblcafe_finalorders so frontend can search by orderno
                        const orderIds = Array.from(
                                new Set(ratingRows.map((r) => (r.orderid ? r.orderid.toString() : "")).filter(Boolean))
                        ).map((id) => new ObjectId(id))

                        const orderNoMap = {}
                        if (orderIds.length > 0) {
                                const { objModel: finalOrderModel } = MainDB.createmodel("tblcafe_finalorders", new _FinalOrders())
                                const orderDocs = await finalOrderModel.find(
                                        { _id: { $in: orderIds } },
                                        { _id: 1, orderno: 1 }
                                ).lean()
                                orderDocs.forEach((doc) => {
                                        orderNoMap[doc._id.toString()] = doc.orderno || ""
                                })
                        }

                        const enrichedRatings = ratingRows.map((r) => {
                                const plain = typeof r.toObject === "function" ? r.toObject() : r
                                return {
                                        ...plain,
                                        orderno: plain.orderno || (plain.orderid ? orderNoMap[plain.orderid.toString()] || "" : "")
                                }
                        })

                        req.ResponseBody = {
                                status: 200,
                                message: Config.resstatuscode['200'],
                                data: enrichedRatings,
                                currentpage: fetchdata.currentpage,
                                nextpage: fetchdata.nextpage,
                                totaldocs: fetchdata.totaldocs
                        };
                        next();

                } catch (err) {
                        console.error("Error: ", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async GetActiveCart(req, res, next) {
                try {
                        if (!req.body.customerid) {
                                req.ResponseBody = { status: 400, message: "Customer ID is required" };
                                return next();
                        }

                        const customerid = new ObjectId(req.body.customerid);
                        const servicetype = parseInt(req.body.servicetype) || 1;

                        const modelActiveCart = MainDB.createmodel("tblcafe_activecart", new _UserCart());
                        const activeCart = await modelActiveCart.objModel.findOne({
                                customerid: customerid,
                                servicetype: servicetype
                        }).lean();

                        if (activeCart) {
                                req.ResponseBody = {
                                        status: 200,
                                        message: "Active cart found",
                                        data: activeCart
                                };
                        } else {
                                req.ResponseBody = {
                                        status: 200,
                                        message: "Active cart empty",
                                        data: {
                                                customerid: customerid,
                                                servicetype: servicetype,
                                                tableid: "",
                                                tableno: "",
                                                items: [],
                                                totalamount: 0
                                        }
                                };
                        }
                        next();
                } catch (err) {
                        console.error("Error in GetActiveCart:", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        };
                        next();
                }
        }

        async SyncActiveCart(req, res, next) {
                try {
                        if (!req.body.customerid) {
                                req.ResponseBody = { status: 400, message: "Customer ID is required" };
                                return next();
                        }

                        const customerid = new ObjectId(req.body.customerid);
                        const servicetype = parseInt(req.body.servicetype) || 1;
                        const rawItems = Array.isArray(req.body.items) ? req.body.items : [];

                        const sanitizedItems = rawItems.map(item => ({
                                foodid: String(item.foodid || item._id || ""),
                                foodcode: String(item.foodcode || item.code || ""),
                                foodname: String(item.foodname || item.name || ""),
                                quantity: Math.max(1, parseInt(item.quantity) || 1),
                                price: String(item.price || "0"),
                                imageurl: String(item.imageurl || item.url || "")
                        })).filter(item => item.foodid);

                        const totalamount = sanitizedItems.reduce((sum, item) => {
                                return sum + (Number(item.price || 0) * Number(item.quantity || 1));
                        }, 0);

                        const tableid = req.body.tableid ? String(req.body.tableid) : "";
                        const tableno = req.body.tableno ? String(req.body.tableno) : "";

                        const modelActiveCart = MainDB.createmodel("tblcafe_activecart", new _UserCart());
                        const updatedCart = await modelActiveCart.objModel.findOneAndUpdate(
                                { customerid: customerid, servicetype: servicetype },
                                {
                                        $set: {
                                                customerid: customerid,
                                                servicetype: servicetype,
                                                tableid: tableid,
                                                tableno: tableno,
                                                items: sanitizedItems,
                                                totalamount: totalamount,
                                                updated_at: new Date().toISOString()
                                        },
                                        $setOnInsert: {
                                                created_at: new Date().toISOString()
                                        }
                                },
                                { upsert: true, new: true, runValidators: true }
                        ).lean();

                        req.ResponseBody = {
                                status: 200,
                                message: "Cart synced successfully",
                                data: updatedCart
                        };
                        next();
                } catch (err) {
                        console.error("Error in SyncActiveCart:", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        };
                        next();
                }
        }

        async UpdateActiveCartItemQuantity(req, res, next) {
                try {
                        if (!req.body.customerid || !req.body.foodid) {
                                req.ResponseBody = { status: 400, message: "Customer ID and Food ID are required" };
                                return next();
                        }

                        const customerid = new ObjectId(req.body.customerid);
                        const servicetype = parseInt(req.body.servicetype) || 1;
                        const foodid = String(req.body.foodid);
                        const quantity = parseInt(req.body.quantity);

                        const modelActiveCart = MainDB.createmodel("tblcafe_activecart", new _UserCart());
                        let cart = await modelActiveCart.objModel.findOne({ customerid, servicetype });

                        if (!cart) {
                                req.ResponseBody = { status: 404, message: "Cart not found" };
                                return next();
                        }

                        let items = cart.items || [];
                        if (quantity <= 0) {
                                items = items.filter(it => it.foodid !== foodid);
                        } else {
                                const target = items.find(it => it.foodid === foodid);
                                if (target) {
                                        target.quantity = quantity;
                                }
                        }

                        const totalamount = items.reduce((sum, item) => {
                                return sum + (Number(item.price || 0) * Number(item.quantity || 1));
                        }, 0);

                        cart.items = items;
                        cart.totalamount = totalamount;
                        cart.updated_at = new Date().toISOString();
                        await cart.save();

                        req.ResponseBody = {
                                status: 200,
                                message: "Quantity updated",
                                data: cart
                        };
                        next();
                } catch (err) {
                        console.error("Error in UpdateActiveCartItemQuantity:", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        };
                        next();
                }
        }

        async RemoveActiveCartItem(req, res, next) {
                try {
                        if (!req.body.customerid || !req.body.foodid) {
                                req.ResponseBody = { status: 400, message: "Customer ID and Food ID are required" };
                                return next();
                        }

                        const customerid = new ObjectId(req.body.customerid);
                        const servicetype = parseInt(req.body.servicetype) || 1;
                        const foodid = String(req.body.foodid);

                        const modelActiveCart = MainDB.createmodel("tblcafe_activecart", new _UserCart());
                        let cart = await modelActiveCart.objModel.findOne({ customerid, servicetype });

                        if (!cart) {
                                req.ResponseBody = { status: 200, message: "Cart already empty", data: { items: [], totalamount: 0 } };
                                return next();
                        }

                        cart.items = (cart.items || []).filter(it => it.foodid !== foodid);
                        cart.totalamount = cart.items.reduce((sum, item) => {
                                return sum + (Number(item.price || 0) * Number(item.quantity || 1));
                        }, 0);
                        cart.updated_at = new Date().toISOString();
                        await cart.save();

                        req.ResponseBody = {
                                status: 200,
                                message: "Item removed from cart",
                                data: cart
                        };
                        next();
                } catch (err) {
                        console.error("Error in RemoveActiveCartItem:", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        };
                        next();
                }
        }

        async ClearActiveCart(req, res, next) {
                try {
                        if (!req.body.customerid) {
                                req.ResponseBody = { status: 400, message: "Customer ID is required" };
                                return next();
                        }

                        const customerid = new ObjectId(req.body.customerid);
                        const servicetype = req.body.servicetype ? parseInt(req.body.servicetype) : null;

                        const filter = { customerid };
                        if (servicetype) {
                                filter.servicetype = servicetype;
                        }

                        const modelActiveCart = MainDB.createmodel("tblcafe_activecart", new _UserCart());
                        await modelActiveCart.objModel.deleteMany(filter);

                        req.ResponseBody = {
                                status: 200,
                                message: "Active cart cleared successfully"
                        };
                        next();
                } catch (err) {
                        console.error("Error in ClearActiveCart:", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        };
                        next();
                }
        }

        async ListRunningOrders(req, res, next) {
                try {
                        const body = req.body || {};
                        const servicetype = body.servicetype ? parseInt(body.servicetype, 10) : null;
                        const searchtext = String(body.searchtext || "").trim().toLowerCase();

                        const match = {};
                        if (servicetype === 1 || servicetype === 2) {
                                match.servicetype = servicetype;
                        }

                        const { objModel: tempModel } = MainDB.createmodel("tblcafe_tempcart", new _AddToCart());
                        const rawOrders = await tempModel.find(match).sort({ _id: -1 }).lean();

                        // Collect unique customer IDs to enrich customer details and active table numbers in batch
                        const custIds = Array.from(
                                new Set(rawOrders.map((o) => (o.customerid ? o.customerid.toString() : "")).filter(Boolean))
                        ).map((id) => new ObjectId(id));

                        const customerMap = {};
                        const tableByCustomer = {};

                        if (custIds.length > 0) {
                                const [{ objModel: custModel }, { objModel: tblModel }] = [
                                        MainDB.createmodel("tblcafe_customerdetails", new _CustomerData()),
                                        MainDB.createmodel("tblcafe_tables", new _Tables())
                                ];

                                const [customers, activeTables] = await Promise.all([
                                        custModel.find(
                                                { _id: { $in: custIds } },
                                                { _id: 1, name: 1, email: 1, contact: 1, tblno: 1 }
                                        ).lean(),
                                        tblModel.find(
                                                { usedby: { $in: custIds }, isavailable: 0 },
                                                { number: 1, usedby: 1, usedat: 1 }
                                        ).lean()
                                ]);

                                customers.forEach((c) => {
                                        customerMap[c._id.toString()] = c;
                                });

                                activeTables.forEach((t) => {
                                        if (t.usedby) {
                                                tableByCustomer[t.usedby.toString()] = t.number;
                                        }
                                });
                        }

                        const enriched = rawOrders.map((order) => {
                                const custKey = order.customerid ? order.customerid.toString() : "";
                                const customer = customerMap[custKey] || {};
                                const items = Array.isArray(order.data) ? order.data : [];
                                const totalItems = items.reduce((sum, it) => sum + (parseInt(it?.quantity, 10) || 1), 0);
                                const assigned = Array.isArray(order.assignemployees) ? order.assignemployees : [];

                                const chef = assigned.find((e) => /\b(chef|chief)\b/i.test(e?.role || "")) || null;
                                const waiter = assigned.find((e) => /\bwaiter\b/i.test(e?.role || "")) || null;
                                const activeTblNo = tableByCustomer[custKey] !== undefined
                                        ? tableByCustomer[custKey]
                                        : (customer.tblno || "");

                                const createdAt =
                                        order.createdAt ||
                                        (order._id && typeof order._id.getTimestamp === "function"
                                                ? order._id.getTimestamp()
                                                : new Date());

                                return {
                                        _id: order._id,
                                        customerid: order.customerid,
                                        customername: customer.name || "Guest Customer",
                                        customeremail: customer.email || "",
                                        customercontact: customer.contact || "",
                                        servicetype: order.servicetype || 1,
                                        tableno: Number(order.servicetype) === 1 ? activeTblNo : "",
                                        items: items.map((it) => ({
                                                foodid: it.foodid,
                                                foodcode: it.foodcode || "",
                                                foodname: it.foodname || "Item",
                                                quantity: parseInt(it.quantity, 10) || 1,
                                                price: parseFloat(it.price || 0),
                                                imageurl: it.imageurl || ""
                                        })),
                                        totalitems: totalItems,
                                        totalamount: Number(order.totalamount || 0),
                                        assignemployees: assigned,
                                        chef: chef
                                                ? {
                                                          employeeid: chef.employeeid,
                                                          name: chef.employeename || "Assigned Chef",
                                                          role: chef.role || "Chef"
                                                  }
                                                : null,
                                        waiter: waiter
                                                ? {
                                                          employeeid: waiter.employeeid,
                                                          name: waiter.employeename || "Assigned Waiter",
                                                          role: waiter.role || "Waiter"
                                                  }
                                                : null,
                                        createdAt
                                };
                        });

                        const filtered = searchtext
                                ? enriched.filter((o) => {
                                          if ((o.customername || "").toLowerCase().includes(searchtext)) return true;
                                          if ((o.customercontact || "").toLowerCase().includes(searchtext)) return true;
                                          if ((o.tableno !== "" && `table ${o.tableno}`.includes(searchtext)) || String(o.tableno) === searchtext) return true;
                                          if ((o.chef?.name || "").toLowerCase().includes(searchtext)) return true;
                                          if ((o.waiter?.name || "").toLowerCase().includes(searchtext)) return true;
                                          return o.items.some((it) => (it.foodname || "").toLowerCase().includes(searchtext));
                                  })
                                : enriched;

                        const summary = enriched.reduce(
                                (acc, o) => {
                                        acc.totalRunning += 1;
                                        if (Number(o.servicetype) === 1) acc.dineInCount += 1;
                                        else acc.takeAwayCount += 1;
                                        acc.totalAmount += Number(o.totalamount || 0);
                                        if (o.chef || o.waiter) acc.assignedCount += 1;
                                        else acc.unassignedCount += 1;
                                        return acc;
                                },
                                {
                                        totalRunning: 0,
                                        dineInCount: 0,
                                        takeAwayCount: 0,
                                        totalAmount: 0,
                                        assignedCount: 0,
                                        unassignedCount: 0
                                }
                        );

                        req.ResponseBody = {
                                status: 200,
                                message: "Running orders fetched successfully",
                                data: filtered,
                                summary
                        };
                        return next();
                } catch (err) {
                        console.error("Error in ListRunningOrders:", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        };
                        return next();
                }
        }
}

export default AddToCart