import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import db from './db.js';
import {auth,roles} from './auth.js';
dotenv.config();
const app=express();
app.use(cors({origin:process.env.CLIENT_URL||'http://localhost:5174'}));
app.use(express.json({limit:'1mb'}));
const token=u=>jwt.sign({id:u.id,name:u.name,email:u.email,role:u.role},process.env.JWT_SECRET,{expiresIn:'1d'});
const fail=(res,msg,status=400)=>res.status(status).json({message:msg});
app.get('/api/health',(_,res)=>res.json({status:'ok',app:'StockFlow API'}));

app.post('/api/auth/register',async(req,res,next)=>{try{
 const name=String(req.body.name||'').trim(),email=String(req.body.email||'').trim().toLowerCase(),password=String(req.body.password||'');
 if(name.length<2||name.length>100)return fail(res,'Enter your name.');
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return fail(res,'Enter a valid email.');
 if(password.length<8)return fail(res,'Password must be at least 8 characters.');
 const c=await db.getConnection();try{await c.beginTransaction();const [exists]=await c.execute('SELECT id FROM users WHERE email=?',[email]);if(exists.length){await c.rollback();return fail(res,'Email already registered.',409);}
 const [count]=await c.execute('SELECT COUNT(*) total FROM users');const role=Number(count[0].total)===0?'owner':'staff';
 const [r]=await c.execute('INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)',[name,email,await bcrypt.hash(password,12),role]);await c.commit();
 const user={id:r.insertId,name,email,role};res.status(201).json({user,token:token(user)});
 }catch(e){await c.rollback();throw e;}finally{c.release();}
}catch(e){next(e);}});
app.post('/api/auth/login',async(req,res,next)=>{try{
 const email=String(req.body.email||'').trim().toLowerCase(),password=String(req.body.password||'');
 const [rows]=await db.execute('SELECT id,name,email,password_hash,role FROM users WHERE email=?',[email]);const r=rows[0];
 if(!r||!(await bcrypt.compare(password,r.password_hash)))return fail(res,'Email or password is incorrect.',401);
 const user={id:r.id,name:r.name,email:r.email,role:r.role};res.json({user,token:token(user)});
}catch(e){next(e);}});
app.get('/api/auth/me',auth,async(req,res,next)=>{try{const [r]=await db.execute('SELECT id,name,email,role FROM users WHERE id=?',[req.user.id]);if(!r.length)return fail(res,'User not found.',404);res.json({user:r[0]});}catch(e){next(e);}});

app.get('/api/dashboard/summary',auth,async(req,res,next)=>{try{
 const [[sales]]=await db.execute("SELECT COALESCE(SUM(subtotal),0) revenue,COUNT(*) sales_count FROM sales WHERE status='completed' AND sale_date>=DATE_FORMAT(CURRENT_DATE,'%Y-%m-01') AND sale_date<DATE_ADD(DATE_FORMAT(CURRENT_DATE,'%Y-%m-01'),INTERVAL 1 MONTH)");
 const [[inventory]]=await db.execute('SELECT COUNT(*) product_count,COALESCE(SUM(stock_quantity*cost_price),0) inventory_value,SUM(stock_quantity<=reorder_level) low_stock_count FROM products');
 const [recentSales]=await db.execute('SELECT s.id,s.receipt_number,s.subtotal,s.status,s.sale_date,c.name customer_name FROM sales s LEFT JOIN customers c ON c.id=s.customer_id ORDER BY s.sale_date DESC LIMIT 6');
 const [lowStock]=await db.execute('SELECT id,name,sku,stock_quantity,reorder_level FROM products WHERE stock_quantity<=reorder_level ORDER BY stock_quantity LIMIT 8');
 res.json({sales,inventory,recentSales,lowStock});
}catch(e){next(e);}});

app.get('/api/products',auth,async(req,res,next)=>{try{const q=`%${String(req.query.search||'').trim()}%`;const [products]=await db.execute('SELECT *, (stock_quantity<=reorder_level) low_stock FROM products WHERE name LIKE ? OR sku LIKE ? OR category LIKE ? ORDER BY name',[q,q,q]);res.json({products});}catch(e){next(e);}});
app.post('/api/products',auth,roles('owner','manager'),async(req,res,next)=>{try{
 const p=req.body;const name=String(p.name||'').trim(),sku=String(p.sku||'').trim().toUpperCase(),category=String(p.category||'General').trim();
 const cost=Number(p.cost_price||0),price=Number(p.selling_price),stock=Number(p.stock_quantity),reorder=Number(p.reorder_level??5);
 if(!name||!sku||!category||![cost,price].every(Number.isFinite)||cost<0||price<=0||!Number.isInteger(stock)||stock<0||!Number.isInteger(reorder)||reorder<0)return fail(res,'Check product details, prices and stock quantities.');
 const [r]=await db.execute('INSERT INTO products(name,sku,category,description,cost_price,selling_price,stock_quantity,reorder_level) VALUES(?,?,?,?,?,?,?,?)',[name,sku,category,p.description||null,cost,price,stock,reorder]);
 if(stock)await db.execute("INSERT INTO stock_movements(product_id,user_id,movement_type,quantity_change,note) VALUES(?,?,'restock',?,'Opening stock')",[r.insertId,req.user.id,stock]);
 res.status(201).json({id:r.insertId,message:'Product created.'});
}catch(e){if(e.code==='ER_DUP_ENTRY')return fail(res,'SKU already exists.',409);next(e);}});
app.put('/api/products/:id',auth,roles('owner','manager'),async(req,res,next)=>{try{
 const p=req.body,stock=Number(p.stock_quantity),cost=Number(p.cost_price||0),price=Number(p.selling_price),reorder=Number(p.reorder_level);
 if(!String(p.name||'').trim()||!String(p.sku||'').trim()||![stock,cost,price,reorder].every(Number.isFinite)||stock<0||cost<0||price<=0||reorder<0||!Number.isInteger(stock)||!Number.isInteger(reorder))return fail(res,'Check product details.');
 const c=await db.getConnection();try{await c.beginTransaction();const [old]=await c.execute('SELECT stock_quantity FROM products WHERE id=? FOR UPDATE',[req.params.id]);if(!old.length){await c.rollback();return fail(res,'Product not found.',404);}
 const diff=stock-Number(old[0].stock_quantity);await c.execute('UPDATE products SET name=?,sku=?,category=?,description=?,cost_price=?,selling_price=?,stock_quantity=?,reorder_level=? WHERE id=?',[p.name.trim(),p.sku.trim().toUpperCase(),p.category||'General',p.description||null,cost,price,stock,reorder,req.params.id]);
 if(diff)await c.execute("INSERT INTO stock_movements(product_id,user_id,movement_type,quantity_change,note) VALUES(?,?,'correction',?,'Stock changed while editing product')",[req.params.id,req.user.id,diff]);await c.commit();res.json({message:'Product updated.'});
 }catch(e){await c.rollback();throw e;}finally{c.release();}
}catch(e){if(e.code==='ER_DUP_ENTRY')return fail(res,'SKU already exists.',409);next(e);}});
app.delete('/api/products/:id',auth,roles('owner'),async(req,res,next)=>{try{const [used]=await db.execute('SELECT id FROM sale_items WHERE product_id=? LIMIT 1',[req.params.id]);if(used.length)return fail(res,'Product is in sales history. Set its stock to zero instead.',409);const [r]=await db.execute('DELETE FROM products WHERE id=?',[req.params.id]);if(!r.affectedRows)return fail(res,'Product not found.',404);res.json({message:'Product deleted.'});}catch(e){next(e);}});
app.post('/api/products/:id/adjust',auth,roles('owner','manager'),async(req,res,next)=>{const change=Number(req.body.quantity_change);if(!Number.isInteger(change)||change===0)return fail(res,'Enter a non-zero whole-number adjustment.');const c=await db.getConnection();try{await c.beginTransaction();const [rows]=await c.execute('SELECT stock_quantity FROM products WHERE id=? FOR UPDATE',[req.params.id]);if(!rows.length){await c.rollback();return fail(res,'Product not found.',404);}const stock=Number(rows[0].stock_quantity)+change;if(stock<0){await c.rollback();return fail(res,'Stock cannot become negative.');}await c.execute('UPDATE products SET stock_quantity=? WHERE id=?',[stock,req.params.id]);await c.execute('INSERT INTO stock_movements(product_id,user_id,movement_type,quantity_change,note) VALUES(?,?,?,?,?)',[req.params.id,req.user.id,change>0?'restock':'correction',change,String(req.body.note||'Manual stock adjustment').slice(0,255)]);await c.commit();res.json({message:'Stock adjusted.',stock_quantity:stock});}catch(e){await c.rollback();next(e);}finally{c.release();}});

app.get('/api/customers',auth,async(req,res,next)=>{try{const [customers]=await db.execute('SELECT * FROM customers ORDER BY name');res.json({customers});}catch(e){next(e);}});
app.post('/api/customers',auth,async(req,res,next)=>{try{const name=String(req.body.name||'').trim(),email=String(req.body.email||'').trim(),phone=String(req.body.phone||'').trim();if(name.length<2)return fail(res,'Enter a customer name.');if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return fail(res,'Enter a valid email.');const [r]=await db.execute('INSERT INTO customers(name,email,phone) VALUES(?,?,?)',[name,email||null,phone||null]);res.status(201).json({id:r.insertId});}catch(e){next(e);}});

app.get('/api/sales',auth,async(req,res,next)=>{try{const [sales]=await db.execute('SELECT s.*,c.name customer_name,u.name staff_name FROM sales s LEFT JOIN customers c ON c.id=s.customer_id JOIN users u ON u.id=s.created_by ORDER BY s.sale_date DESC LIMIT 200');res.json({sales});}catch(e){next(e);}});
app.post('/api/sales',auth,async(req,res,next)=>{const items=Array.isArray(req.body.items)?req.body.items:[];if(!items.length||items.length>50)return fail(res,'A sale needs 1 to 50 items.');const grouped=new Map();for(const i of items){const id=Number(i.product_id),qty=Number(i.quantity);if(!Number.isInteger(id)||id<1||!Number.isInteger(qty)||qty<1)return fail(res,'Each item needs a product and whole-number quantity.');grouped.set(id,(grouped.get(id)||0)+qty);}const c=await db.getConnection();try{await c.beginTransaction();const customer=req.body.customer_id?Number(req.body.customer_id):null;if(customer){const [cr]=await c.execute('SELECT id FROM customers WHERE id=?',[customer]);if(!cr.length){await c.rollback();return fail(res,'Customer not found.');}}
 let total=0,lines=[];for(const [id,qty] of grouped){const [pr]=await c.execute('SELECT id,name,selling_price,stock_quantity FROM products WHERE id=? FOR UPDATE',[id]);if(!pr.length){await c.rollback();return fail(res,'Product not found.');}const p=pr[0];if(Number(p.stock_quantity)<qty){await c.rollback();return fail(res,`Not enough stock for ${p.name}. Available: ${p.stock_quantity}.`);}const price=Number(p.selling_price),line=price*qty;total+=line;lines.push({id,qty,name:p.name,price,line});}
 const receipt=`SF-${Date.now()}-${Math.floor(Math.random()*900+100)}`;const [sr]=await c.execute('INSERT INTO sales(receipt_number,customer_id,created_by,subtotal) VALUES(?,?,?,?)',[receipt,customer,req.user.id,total]);
 for(const l of lines){await c.execute('UPDATE products SET stock_quantity=stock_quantity-? WHERE id=?',[l.qty,l.id]);await c.execute('INSERT INTO sale_items(sale_id,product_id,product_name,quantity,unit_price,line_total) VALUES(?,?,?,?,?,?)',[sr.insertId,l.id,l.name,l.qty,l.price,l.line]);await c.execute("INSERT INTO stock_movements(product_id,user_id,movement_type,quantity_change,note) VALUES(?,?,'sale',?,?)",[l.id,req.user.id,-l.qty,`Sale ${receipt}`]);}
 await c.commit();res.status(201).json({message:'Sale completed and stock updated.',receipt_number:receipt,subtotal:total});
}catch(e){await c.rollback();next(e);}finally{c.release();}});
app.post('/api/sales/:id/cancel',auth,async(req,res,next)=>{const c=await db.getConnection();try{await c.beginTransaction();const [s]=await c.execute('SELECT * FROM sales WHERE id=? FOR UPDATE',[req.params.id]);if(!s.length){await c.rollback();return fail(res,'Sale not found.',404);}if(s[0].status==='cancelled'){await c.rollback();return fail(res,'Sale already cancelled.',409);}const [lines]=await c.execute('SELECT product_id,quantity FROM sale_items WHERE sale_id=?',[req.params.id]);for(const l of lines){await c.execute('UPDATE products SET stock_quantity=stock_quantity+? WHERE id=?',[l.quantity,l.product_id]);await c.execute("INSERT INTO stock_movements(product_id,user_id,movement_type,quantity_change,note) VALUES(?,?,'sale_cancelled',?,?)",[l.product_id,req.user.id,l.quantity,`Cancelled ${s[0].receipt_number}`]);}await c.execute("UPDATE sales SET status='cancelled' WHERE id=?",[req.params.id]);await c.commit();res.json({message:'Sale cancelled and stock restored.'});}catch(e){await c.rollback();next(e);}finally{c.release();}});

app.get('/api/team',auth,roles('owner','manager'),async(req,res,next)=>{try{const [team]=await db.execute('SELECT id,name,email,role,created_at FROM users ORDER BY created_at');res.json({team});}catch(e){next(e);}});
app.patch('/api/team/:id/role',auth,roles('owner'),async(req,res,next)=>{try{const role=req.body.role;if(!['manager','staff'].includes(role))return fail(res,'Choose manager or staff.');if(Number(req.params.id)===req.user.id)return fail(res,'You cannot change your own role.');const [r]=await db.execute('UPDATE users SET role=? WHERE id=? AND role<>"owner"',[role,req.params.id]);if(!r.affectedRows)return fail(res,'Member not found.',404);res.json({message:'Role updated.'});}catch(e){next(e);}});

app.use((err,req,res,next)=>{console.error(err);res.status(500).json({message:'Server error. Check the backend terminal.'});});
app.listen(Number(process.env.PORT||5001),()=>console.log(`StockFlow API running on http://localhost:${process.env.PORT||5001}`));
