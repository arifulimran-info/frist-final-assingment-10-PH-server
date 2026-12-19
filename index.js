import app from "./src/app.js";

const port = process.env.PORT || 5000;
app.listen(port, () => console.log(`CaterPro server running on port ${port}`));
