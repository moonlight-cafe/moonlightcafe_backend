import { Config, Methods, MainDB } from "../../config/Init.js"
import _FavoriteModel from "../../model/FavoriteModel.js"
import _FoodItems from "../../model/FoodItems.js"


const ObjectId = Methods.getObjectId()

export default class Favorite {
        async AddtoFavorite(req, res, next) {
                try {
                        const { customerid, foodid, foodcode = "", foodname = "" } = req.body;
                        if (!ObjectId.isValid(customerid) || !ObjectId.isValid(foodid)) {
                                req.ResponseBody = {
                                        status: 400,
                                        message: "Invalid customer or food item ID."
                                };
                                return next();
                        }

                        const { objModel } = MainDB.createmodel("tblcafe_favorites", new _FavoriteModel());
                        const custObjId = new ObjectId(customerid);
                        const foodObjId = new ObjectId(foodid);

                        await objModel.updateOne(
                                { customerid: custObjId, foodid: foodObjId },
                                { $setOnInsert: { customerid: custObjId, foodid: foodObjId, foodcode } },
                                { upsert: true }
                        );

                        req.ResponseBody = {
                                status: 200,
                                message: `${foodname} has been added to your favorites.`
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

        async ListFavorite(req, res, next) {
                try {
                        const fetchdata = await MainDB.getmenual("tblcafe_favorites", new _FavoriteModel(), [{ $match: { customerid: new ObjectId(req.body.customerid) } }]);
                        const foodids = (fetchdata.ResultData || []).map(id => new ObjectId(id.foodid));
                        if (foodids.length === 0) {
                                req.ResponseBody = {
                                        status: 200,
                                        message: "Favorites fetched successfully",
                                        data: []
                                };
                                return next();
                        }
                        const fetchFoodItem = await MainDB.getmenual("tblcafe_fooditems", new _FoodItems(), [{ $match: { _id: { $in: foodids } } }])
                        req.ResponseBody = {
                                status: 200,
                                message: "Cart Inserted successfully",
                                data: fetchFoodItem.ResultData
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

        async RemoveFavorite(req, res, next) {
                try {
                        const { customerid, foodid, foodname = "" } = req.body;
                        if (!ObjectId.isValid(customerid) || !ObjectId.isValid(foodid)) {
                                req.ResponseBody = {
                                        status: 400,
                                        message: "Invalid customer or food item ID."
                                };
                                return next();
                        }

                        const { objModel } = MainDB.createmodel("tblcafe_favorites", new _FavoriteModel());
                        await objModel.deleteOne({
                                customerid: new ObjectId(customerid),
                                foodid: new ObjectId(foodid)
                        });

                        req.ResponseBody = {
                                status: 200,
                                message: `${foodname} has been removed from your favorites.`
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
}