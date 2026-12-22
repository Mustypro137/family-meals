-- 20 starter meals and the foods they use. Everything starts as "finished" until the family marks what it has.
insert into family_meals.foods (name, grp, allergens) values
('Plantain','fruit','{}'),('Banana','fruit','{}'),('Oranges','fruit','{}'),('Watermelon','fruit','{}'),('Pineapple','fruit','{}'),
('Tomatoes','vegetable','{}'),('Red bell pepper','vegetable','{}'),('Green bell pepper','vegetable','{}'),('Scotch bonnet','vegetable','{}'),
('Onions','vegetable','{}'),('Spinach','vegetable','{}'),('Ugu leaves','vegetable','{}'),('Scent leaf','vegetable','{}'),('Okra','vegetable','{}'),
('Carrots','vegetable','{}'),('Green peas','vegetable','{}'),('Lettuce','vegetable','{}'),('Cucumber','vegetable','{}'),('Pumpkin','vegetable','{}'),
('Yam','vegetable','{}'),('Potatoes','vegetable','{}'),('Garlic and ginger','vegetable','{}'),
('Chicken','meat_fish','{}'),('Beef','meat_fish','{}'),('Assorted meat','meat_fish','{}'),('Catfish','meat_fish','{fish}'),('Mackerel','meat_fish','{fish}'),
('Smoked fish','meat_fish','{fish}'),('Stockfish','meat_fish','{fish}'),('Crayfish','meat_fish','{shellfish}'),
('Rice','grain','{}'),('Ofada rice','grain','{}'),('Tuwo rice','grain','{}'),('Brown beans','grain','{}'),('Pounded yam flour','grain','{}'),
('Semovita','grain','{wheat}'),('Garri','grain','{}'),('Pap (akamu)','grain','{}'),('Spaghetti','grain','{wheat}'),('Instant noodles','grain','{wheat,soy}'),
('Eggs','other','{egg}'),('Groundnuts','other','{peanut}'),('Suya spice (yaji)','other','{peanut}'),('Egusi','other','{}'),('Ogbono','other','{}'),
('Locust beans (iru)','other','{soy}'),('Palm oil','other','{}'),('Vegetable oil','other','{}'),('Tomato paste','other','{}'),
('Coconut milk','other','{}'),('Curry and thyme','other','{}'),('Pepper soup spice','other','{}'),('Seasoning cubes','other','{soy}'),('Milk','other','{milk}');

with m(name, minutes, art, foods) as (values
('Jollof rice and chicken',70,'jollof','{Rice,Chicken,Tomatoes,Red bell pepper,Scotch bonnet,Onions,Tomato paste,Vegetable oil,Curry and thyme,Seasoning cubes}'::text[]),
('Fried rice and chicken',75,'friedrice','{Rice,Chicken,Carrots,Green peas,Green bell pepper,Onions,Vegetable oil,Curry and thyme,Seasoning cubes}'),
('Egusi soup and pounded yam',60,'egusi','{Egusi,Pounded yam flour,Assorted meat,Stockfish,Crayfish,Ugu leaves,Scotch bonnet,Onions,Palm oil,Seasoning cubes}'),
('Efo riro and semovita',50,'eforiro','{Spinach,Semovita,Beef,Smoked fish,Crayfish,Red bell pepper,Scotch bonnet,Onions,Locust beans (iru),Palm oil,Seasoning cubes}'),
('Ogbono soup and eba',50,'ogbono','{Ogbono,Garri,Beef,Stockfish,Crayfish,Ugu leaves,Scotch bonnet,Palm oil,Seasoning cubes}'),
('Okra soup and eba',40,'okra','{Okra,Garri,Beef,Smoked fish,Crayfish,Scotch bonnet,Onions,Palm oil,Seasoning cubes}'),
('Tuwo and miyan taushe',70,'taushe','{Tuwo rice,Pumpkin,Groundnuts,Spinach,Beef,Red bell pepper,Onions,Locust beans (iru),Palm oil,Seasoning cubes}'),
('Moi moi and pap',75,'moimoi','{Brown beans,Eggs,Red bell pepper,Scotch bonnet,Onions,Crayfish,Vegetable oil,Pap (akamu),Seasoning cubes}'),
('Akara and pap',45,'akara','{Brown beans,Scotch bonnet,Onions,Vegetable oil,Pap (akamu),Milk}'),
('Beans and fried plantain',70,'beans','{Brown beans,Plantain,Onions,Scotch bonnet,Palm oil,Crayfish,Seasoning cubes}'),
('Yam porridge',45,'yamporridge','{Yam,Red bell pepper,Scotch bonnet,Onions,Smoked fish,Spinach,Palm oil,Seasoning cubes}'),
('Boiled yam and egg sauce',35,'yamegg','{Yam,Eggs,Tomatoes,Green bell pepper,Onions,Vegetable oil,Seasoning cubes}'),
('White rice and beef stew',60,'stew','{Rice,Beef,Tomatoes,Red bell pepper,Scotch bonnet,Onions,Vegetable oil,Curry and thyme,Seasoning cubes}'),
('Ofada rice and ayamase',80,'ofada','{Ofada rice,Assorted meat,Eggs,Green bell pepper,Scotch bonnet,Onions,Locust beans (iru),Palm oil,Seasoning cubes}'),
('Catfish pepper soup',40,'peppersoup','{Catfish,Scotch bonnet,Onions,Scent leaf,Garlic and ginger,Pepper soup spice,Seasoning cubes}'),
('Jollof spaghetti',35,'spaghetti','{Spaghetti,Tomatoes,Red bell pepper,Scotch bonnet,Onions,Carrots,Vegetable oil,Curry and thyme,Seasoning cubes}'),
('Noodles and fried egg',15,'noodles','{Instant noodles,Eggs,Onions,Carrots,Green bell pepper,Vegetable oil}'),
('Plantain and fish stew',45,'plantainfish','{Plantain,Mackerel,Tomatoes,Red bell pepper,Scotch bonnet,Onions,Vegetable oil,Curry and thyme,Seasoning cubes}'),
('Beef suya and salad',50,'suya','{Beef,Suya spice (yaji),Vegetable oil,Onions,Tomatoes,Cucumber,Lettuce}'),
('Coconut chicken curry and rice',50,'curry','{Chicken,Rice,Potatoes,Carrots,Onions,Garlic and ginger,Coconut milk,Curry and thyme,Vegetable oil,Seasoning cubes}')
), ins as (insert into family_meals.meals (name, minutes, art) select name, minutes, art from m returning id, name)
insert into family_meals.meal_foods select ins.id, f.id from ins join m using (name) cross join unnest(m.foods) x join family_meals.foods f on f.name = x;
