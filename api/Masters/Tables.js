import { Config, Methods, MainDB } from "../../config/Init.js"
import { getCurrentSettings, evaluateCafeStatus } from "./Settings.js"
import _Tables from "../../model/Tables.js"
import _TakeAway from "../../model/TakeAway.js"
import _CustomerData from '../../model/CustomerDetails/CustomerDetails.js'
import _FinalOrders from "../../model/FinalOrders.js"

const ObjectId = Methods.getObjectId()
class Table {
        async FreeTables(req, res, next) {
                try {
                        // const FoodItems = await MainDB.getmenual("tblcafe_tables", new _Tables(), [{ $match: { isavailable: 1, iscleaned: 1 } }, { $sort: { number: 1 } }])
                        const FoodItems = await MainDB.getmenual("tblcafe_tables", new _Tables(), [{ $match: {} }, { $sort: { number: 1 } }])
                        req.ResponseBody = {
                                status: 200,
                                message: "Table List",
                                data: FoodItems.ResultData
                        }
                        next()
                } catch (error) {
                        console.error("Error: ", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }

        async AddTables(req, res, next) {
                try {
                        const existingData = await MainDB.getmenual("tblcafe_tables", new _Tables(), [{ $match: { number: parseInt(req.body.number) } }]);

                        if (existingData.ResultData.length) {
                                req.ResponseBody = {
                                        status: 400,
                                        message: `Table ${req.body.number} is already exists.`
                                }

                                return next()
                        }

                        const adddata = await MainDB.executedata("i", new _Tables(), "tblcafe_tables", req.body)

                        req.ResponseBody = {
                                status: adddata.status,
                                message: adddata.status == 200 ? "Table Inserted" : adddata.message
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

        async BookTable(req, res, next) {
                try {
                        let ResponseBody = {}
                        const customerId = req.body.customerid;
                        const tableId = req.body._id;

                        if (!customerId || !tableId) {
                                req.ResponseBody = { status: 400, message: "Customer ID and Table ID are required" };
                                return next();
                        }

                        // 1. Check if customer has any unpaid previous dine-in orders
                        const pendingOrders = await MainDB.getmenual(
                                "tblcafe_finalorders",
                                new _FinalOrders(),
                                [{ $match: { customerid: new ObjectId(customerId), servicetype: 1, ispaid: 0 } }, { $sort: { _id: -1 } }, { $limit: 1 }]
                        );

                        if (pendingOrders.ResultData.length > 0) {
                                const pending = pendingOrders.ResultData[0];
                                req.ResponseBody = {
                                        status: 402,
                                        message: `You have an unpaid order (${pending.orderno}) on Table ${pending.tableno}. Please complete your payment before selecting a table.`,
                                        pendingPayment: true,
                                        order: {
                                                _id: pending._id,
                                                orderno: pending.orderno,
                                                tableno: pending.tableno,
                                                totalamount: pending.totalamount
                                        }
                                };
                                return next();
                        }

                        // Block new table selection when cafe is closed
                        const settings = await getCurrentSettings();
                        const cafeStatus = evaluateCafeStatus(settings);
                        if (!cafeStatus.isOpen) {
                                req.ResponseBody = {
                                        status: 403,
                                        cafeClosed: true,
                                        message: cafeStatus.message || "Cafe is currently closed. Table cannot be selected right now."
                                };
                                return next();
                        }

                        // 2. Check if customer already has an active table occupied
                        const existingTable = await MainDB.getmenual(
                                "tblcafe_tables",
                                new _Tables(),
                                [{ $match: { usedby: new ObjectId(customerId), isavailable: 0 } }]
                        );

                        if (existingTable.ResultData.length > 0) {
                                const currentTbl = existingTable.ResultData[0];
                                if (currentTbl._id.toString() === tableId.toString()) {
                                        // Already booked this exact table
                                        req.ResponseBody = {
                                                status: 200,
                                                message: `You are already seated at Table ${currentTbl.number}`,
                                                data: currentTbl
                                        };
                                        return next();
                                } else {
                                        // Trying to book a second different table!
                                        req.ResponseBody = {
                                                status: 400,
                                                message: `You are already seated at Table ${currentTbl.number}. You cannot select multiple tables.`,
                                                hasActiveTable: true,
                                                table: currentTbl
                                        };
                                        return next();
                                }
                        }

                        // 3. Check if requested table is available
                        const checkavailabletbl = await MainDB.getmenual(
                                "tblcafe_tables",
                                new _Tables(),
                                [{ $match: { _id: new ObjectId(tableId), isavailable: 1 } }]
                        );

                        if (!checkavailabletbl.ResultData.length) {
                                ResponseBody.status = 400;
                                ResponseBody.message = "Table is already Booked !";
                                req.ResponseBody = ResponseBody;
                                return next();
                        }

                        // 4. Fetch customer basic details
                        const custData = await MainDB.getmenual(
                                'tblcafe_customerdetails',
                                new _CustomerData(),
                                [{ $match: { _id: new ObjectId(customerId) } }]
                        );
                        const customer = custData.ResultData[0] || {};
                        const customerName = req.body.customername || customer.name || "";
                        const customerEmail = req.body.customeremail || customer.email || "";
                        const customerContact = req.body.customercontact || customer.contact || "";

                        const tableUpdate = {
                                isavailable: 0,
                                usedby: new ObjectId(customerId),
                                usedbyname: customerName,
                                usedbyemail: customerEmail,
                                usedbycontact: customerContact,
                                usedat: Methods.getdatetimeisostr(),
                                freedbyadmin: false
                        };

                        const busytable = await MainDB.Update("tblcafe_tables", new _Tables(), [{ _id: new ObjectId(tableId) }, tableUpdate]);

                        await MainDB.Update(
                                'tblcafe_customerdetails',
                                new _CustomerData(),
                                [{ _id: new ObjectId(customerId) }, { tblno: req.body.tableno, tableid: new ObjectId(tableId) }]
                        );

                        ResponseBody.status = busytable.status;
                        ResponseBody.message = busytable.status === 200 ? "Table Booked Successfully" : busytable.message;
                        ResponseBody.data = { _id: tableId, tableno: req.body.tableno };
                        req.ResponseBody = ResponseBody;
                        next();
                } catch (error) {
                        console.error("BookTable Error: ", error);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        };
                        next();
                }
        }

        async RemoveTables(req, res, next) {
                try {
                        const deletedata = await MainDB.Delete("tblcafe_tables", new _Tables(), { _id: new ObjectId(req.body._id) });
                        req.ResponseBody = {
                                status: deletedata.status,
                                message: deletedata.status == 200 ? "Table Deleted Successfully." : deletedata.message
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

        async ListTables(req, res, next) {
                try {
                        var PaginationInfo = req.body.paginationinfo;
                        const requiredPage = { pageno: PaginationInfo.pageno, skip: (PaginationInfo.pageno - 1) * PaginationInfo.pagelimit, pagelimit: PaginationInfo.pagelimit };
                        var pipeline = [];
                        var sort = Object.keys(PaginationInfo.sort).length !== 0 ? PaginationInfo.sort : {};
                        pipeline.push(...Methods.GetPipelineForFilter(PaginationInfo.filter));
                        const searchtext = req.body.searchtext || ""
                        let projection = PaginationInfo.projection ? PaginationInfo.projection : {};

                        if (searchtext !== "") {
                                pipeline.push(...Methods.GetGlobalSearchFilter(new _Tables(), searchtext, ["number"]))
                        }

                        const fetchdata = await MainDB.getmenual("tblcafe_tables", new _Tables(), pipeline, requiredPage, sort, false, projection)

                        req.ResponseBody = {
                                status: 200,
                                message: Config.resstatuscode['200'],
                                data: fetchdata.ResultData,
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

        async UpdateTable(req, res, next) {
                try {
                        let ResponseBody = {}

                        if (req.body.number !== undefined && req.body.number !== "") {
                                let checkdata = await MainDB.getmenual('tblcafe_tables', new _Tables(), [{ $match: { number: parseInt(req.body.number), _id: { $ne: new ObjectId(req.body._id) } } }])

                                if (checkdata.ResultData.length) {
                                        ResponseBody.status = 400
                                        ResponseBody.message = "Data already Exsist"
                                        req.ResponseBody = ResponseBody
                                        return next()
                                }
                        }
                        let checkid = await MainDB.getmenual('tblcafe_tables', new _Tables(), [{ $match: { _id: new ObjectId(req.body._id) } }])

                        if (!checkid.ResultData.length) {
                                ResponseBody.status = 400
                                ResponseBody.message = Config.errmsg['notexist']
                                req.ResponseBody = ResponseBody
                                return next()
                        }

                        const existingTable = checkid.ResultData[0];
                        // Whenever a table is marked Available (isavailable = 1), clear occupant data in BOTH tables and customer details
                        if (Number(req.body.isavailable) === 1) {
                                req.body.isavailable = 1;
                                req.body.usedby = null;
                                req.body.usedbyname = "";
                                req.body.usedbyemail = "";
                                req.body.usedbycontact = "";
                                req.body.usedat = "";
                                req.body.freedbyadmin = true;

                                if (existingTable.usedby) {
                                        await MainDB.Update(
                                                'tblcafe_customerdetails',
                                                new _CustomerData(),
                                                [{ _id: new ObjectId(existingTable.usedby) }, { tblno: "", tableid: null, redirecturl: "" }]
                                        );
                                }
                        }

                        req.body.updated_at = Methods.getdatetimeisostr()
                        const updatedata = await MainDB.Update('tblcafe_tables', new _Tables(), [{ _id: new ObjectId(req.body._id) }, req.body])
                        ResponseBody.status = updatedata.status
                        ResponseBody.message = updatedata.status == 200 ? "Table Updated Successfully" : updatedata.message
                        req.ResponseBody = ResponseBody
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

        async TakeAwayURL(req, res, next) {
                try {
                        let ResponseBody = {}

                        const settings = await getCurrentSettings();
                        const cafeStatus = evaluateCafeStatus(settings);
                        if (!cafeStatus.isOpen) {
                                req.ResponseBody = {
                                        status: 403,
                                        cafeClosed: true,
                                        message: cafeStatus.message || "Cafe is currently closed. Ordering is unavailable right now."
                                };
                                return next();
                        }

                        let redirecturl;
                        let isRedirectUrlUnique = false;
                        while (!isRedirectUrlUnique) {
                                redirecturl = Methods.generateRandomString(18);
                                const existingUrl = await MainDB.getmenual("tblcafe_takeaway", new _TakeAway(), [{ $match: { redirecturl: redirecturl } }]
                                );
                                if (existingUrl.ResultData.length === 0) {
                                        isRedirectUrlUnique = true;
                                }
                        }

                        let billno;
                        let isBillNoUnique = false;
                        while (!isBillNoUnique) {
                                billno = Methods.generateRandomNumber(12);
                                const existingBill = await MainDB.getmenual("tblcafe_takeaway", new _TakeAway(), [{ $match: { billno: billno } }]
                                );
                                if (existingBill.ResultData.length === 0) {
                                        isBillNoUnique = true;
                                }
                        }


                        const adddata = await MainDB.executedata("i", new _TakeAway(), "tblcafe_takeaway", {
                                redirecturl: redirecturl,
                                customerid: req.body._id,
                                customername: req.body.name,
                                customeremail: req.body.email,
                                customercontact: req.body.contact,
                                created_at: Methods.getdatetimeisostr(),
                                updated_at: Methods.getdatetimestr(),
                                billno: billno,
                        })

                        ResponseBody.status = 200
                        ResponseBody.message = "Takeaway"
                        ResponseBody.redirecturl = redirecturl
                        req.ResponseBody = ResponseBody
                        next()

                } catch (error) {
                        console.error("Error: ", err);
                        req.ResponseBody = {
                                status: 500,
                                message: Config.resstatuscode['500']
                        }
                        next()
                }
        }
        async CheckCustomerTableSession(req, res, next) {
                try {
                        const customerid = req.body.customerid || req.body._id;
                        if (!customerid) {
                                req.ResponseBody = { status: 400, message: "Customer ID is required" };
                                return next();
                        }

                        // 1. Check for unpaid previous Dine-In orders
                        const pendingOrders = await MainDB.getmenual(
                                "tblcafe_finalorders",
                                new _FinalOrders(),
                                [{ $match: { customerid: new ObjectId(customerid), servicetype: 1, ispaid: 0 } }, { $sort: { _id: -1 } }, { $limit: 1 }]
                        );

                        if (pendingOrders.ResultData.length > 0) {
                                const pending = pendingOrders.ResultData[0];
                                req.ResponseBody = {
                                        status: 402,
                                        message: `You have an unpaid order (${pending.orderno}) on Table ${pending.tableno}. Please complete your payment before selecting a table.`,
                                        pendingPayment: true,
                                        order: {
                                                _id: pending._id,
                                                orderno: pending.orderno,
                                                tableno: pending.tableno,
                                                totalamount: pending.totalamount,
                                                amount: pending.amount
                                        }
                                };
                                return next();
                        }

                        // 2. Check if customer is already occupying an active table
                        const activeTable = await MainDB.getmenual(
                                "tblcafe_tables",
                                new _Tables(),
                                [{ $match: { usedby: new ObjectId(customerid), isavailable: 0 } }, { $limit: 1 }]
                        );

                        if (activeTable.ResultData.length > 0) {
                                const tbl = activeTable.ResultData[0];
                                req.ResponseBody = {
                                        status: 200,
                                        message: `Active table found: Table ${tbl.number}`,
                                        hasActiveTable: true,
                                        pendingPayment: false,
                                        table: {
                                                _id: tbl._id,
                                                number: tbl.number,
                                                usedat: tbl.usedat,
                                                url: tbl.url || ""
                                        }
                                };
                                return next();
                        }

                        // 3. No pending payment and no active table
                        req.ResponseBody = {
                                status: 200,
                                message: "No active table session",
                                hasActiveTable: false,
                                pendingPayment: false
                        };
                        next();
                } catch (err) {
                        console.error("CheckCustomerTableSession Error: ", err);
                        req.ResponseBody = { status: 500, message: Config.resstatuscode['500'] };
                        next();
                }
        }

        async AdminFreeTable(req, res, next) {
                try {
                        const tableId = req.body._id;
                        if (!tableId) {
                                req.ResponseBody = { status: 400, message: "Table ID is required" };
                                return next();
                        }

                        const tblData = await MainDB.getmenual(
                                "tblcafe_tables",
                                new _Tables(),
                                [{ $match: { _id: new ObjectId(tableId) } }]
                        );

                        if (!tblData.ResultData.length) {
                                req.ResponseBody = { status: 404, message: "Table not found" };
                                return next();
                        }

                        const table = tblData.ResultData[0];

                        // If table was used by a customer, remove table from customer details
                        if (table.usedby) {
                                await MainDB.Update(
                                        'tblcafe_customerdetails',
                                        new _CustomerData(),
                                        [{ _id: new ObjectId(table.usedby) }, { tblno: "", tableid: null, redirecturl: "" }]
                                );
                        }

                        // Free the table in tblcafe_tables
                        const updateRes = await MainDB.Update(
                                "tblcafe_tables",
                                new _Tables(),
                                [
                                        { _id: new ObjectId(tableId) },
                                        {
                                                isavailable: 1,
                                                usedby: null,
                                                usedbyname: "",
                                                usedbyemail: "",
                                                usedbycontact: "",
                                                usedat: "",
                                                freedbyadmin: true
                                        }
                                ]
                        );

                        req.ResponseBody = {
                                status: 200,
                                message: `Table ${table.number} has been freed successfully.`,
                                data: updateRes.data
                        };
                        next();
                } catch (err) {
                        console.error("AdminFreeTable Error: ", err);
                        req.ResponseBody = { status: 500, message: Config.resstatuscode['500'] };
                        next();
                }
        }

        async VerifyTableSession(req, res, next) {
                try {
                        const { tableid, customerid } = req.body;
                        if (!tableid || !customerid) {
                                req.ResponseBody = { status: 400, message: "Table ID and Customer ID are required" };
                                return next();
                        }

                        const tblData = await MainDB.getmenual(
                                "tblcafe_tables",
                                new _Tables(),
                                [{ $match: { _id: new ObjectId(tableid) } }]
                        );

                        if (!tblData.ResultData.length) {
                                req.ResponseBody = { status: 410, message: "Table no longer exists", tableFreed: true };
                                return next();
                        }

                        const table = tblData.ResultData[0];

                        // If table is now available (1) or usedby is not this customer
                        const isCustomerTable = table.isavailable === 0 && table.usedby && table.usedby.toString() === customerid.toString();

                        if (!isCustomerTable) {
                                req.ResponseBody = {
                                        status: 410,
                                        message: "Your table has been freed by the cafe management. You have been removed from this table.",
                                        tableFreed: true
                                };
                                return next();
                        }

                        req.ResponseBody = {
                                status: 200,
                                message: "Table session active",
                                active: true,
                                tableFreed: false,
                                table: {
                                        _id: table._id,
                                        number: table.number
                                }
                        };
                        next();
                } catch (err) {
                        console.error("VerifyTableSession Error: ", err);
                        req.ResponseBody = { status: 500, message: Config.resstatuscode['500'] };
                        next();
                }
        }

}

export default Table